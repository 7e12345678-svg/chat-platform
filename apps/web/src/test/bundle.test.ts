// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/* ============================================================
 * WHAT THE BROWSER DOWNLOADS
 *
 * One careless import can add hundreds of kB to the first load
 * (zod alone was 130 kB, pulled in by a one-line helper). These
 * tests follow the imports from the pages and fail when something
 * heavy comes back.
 * ============================================================ */

const SRC = path.resolve(__dirname, "..");

/** "use client" code that isn't a test. */
function clientFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) return name === "__tests__" ? [] : clientFiles(file);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [file] : [];
  });
}

function resolveLocal(specifier: string, from: string): string | null {
  const base = specifier.startsWith("@/")
    ? path.join(SRC, specifier.slice(2))
    : specifier.startsWith(".")
      ? path.resolve(path.dirname(from), specifier)
      : null;

  if (!base) return null;

  return (
    [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")].find(
      (file) => existsSync(file) && statSync(file).isFile(),
    ) ?? null
  );
}

/** Modules a file really loads: type-only imports disappear in the build. */
function staticImports(file: string): string[] {
  const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const found: string[] = [];

  for (const [, clause = "", specifier] of code.matchAll(/^[ \t]*(?:import|export)\s+([^"';]*?\sfrom\s+)?["']([^"']+)["']/gm)) {
    if (/^type\s/.test(clause)) continue;

    const named = /^\{([\s\S]*)\}\s*from\s+$/.exec(clause)?.[1];
    const onlyTypes = named !== undefined && named.split(",").every((item) => !item.trim() || /^\s*type\s/.test(item));
    if (!onlyTypes) found.push(specifier);
  }

  return found;
}

/** Everything loaded together with `entry`: source files, and packages with who asked for them. */
function loadedWith(entry: string) {
  const files = new Set<string>();
  const packages = new Map<string, string>();
  const queue = [path.join(SRC, entry)];

  for (let file = queue.pop(); file; file = queue.pop()) {
    if (files.has(file)) continue;
    files.add(file);

    for (const specifier of staticImports(file)) {
      const local = resolveLocal(specifier, file);
      if (local) queue.push(local);
      else if (!specifier.startsWith(".") && !specifier.startsWith("@/")) {
        packages.set(specifier, path.relative(SRC, file));
      }
    }
  }

  return { files: [...files].map((file) => path.relative(SRC, file)), packages };
}

/** Every <img …> of a component: where it is, and its attributes. */
function imageTags(file: string) {
  const code = readFileSync(file, "utf8");

  return [...code.matchAll(/<img\s/g)].map((match) => {
    let end = match.index;
    for (let depth = 0; depth > 0 || code[end] !== ">"; end += 1) {
      if (code[end] === "{") depth += 1;
      if (code[end] === "}") depth -= 1;
    }

    return {
      at: `${path.relative(SRC, file)}:${code.slice(0, match.index).split("\n").length}`,
      tag: code.slice(match.index, end),
    };
  });
}

describe("photos", () => {
  it("in chats, the feed and lists wait until they scroll into view", () => {
    // What the person just opened or picked must show at once.
    const shownNow = /src=\{(image\.url|selectedImageUrl|story\.imageUrl|previewUrl|previews\[index\]|thumbnail|setup\.qrCode|qr\.picture|result\.url|photo\.url)\}/;
    const images = clientFiles(path.join(SRC, "components")).flatMap(imageTags);

    expect(images.length).toBeGreaterThan(10);
    expect(images.filter(({ tag }) => !shownNow.test(tag) && !tag.includes('loading="lazy"')).map(({ at }) => at)).toEqual([]);
  });
});

describe("browser bundle", () => {
  it("has no server-only packages in any component or page", () => {
    const entries = [...clientFiles(path.join(SRC, "components")), ...clientFiles(path.join(SRC, "app")).filter((file) => /page\.tsx$/.test(file))];
    const problems = entries.flatMap((entry) => {
      const { packages } = loadedWith(path.relative(SRC, entry));
      return ["zod", "web-push", "next/headers", "@anthropic-ai/sdk", "aws4fetch"]
        .filter((name) => packages.has(name))
        .map((name) => `${path.relative(SRC, entry)} loads ${name} through ${packages.get(name)}`);
    });

    expect(problems).toEqual([]);
  });

  it("keeps screens that aren't shown at start out of the first load", () => {
    const { files } = loadedWith("components/app/ChatApp.tsx");
    const onDemand = [
      "components/app/PerformanceReporter.tsx",
      "components/calls/CallOverlay.tsx",
      "components/calls/GroupCallOverlay.tsx",
      "components/chat/ForwardDialog.tsx",
      "components/chat/ImageViewer.tsx",
      "components/chat/LocationDialog.tsx",
      "components/chat/NewConversationDialog.tsx",
      "components/chat/PollDialog.tsx",
      "components/chat/StickerPicker.tsx",
      "components/companion/CompanionIntroDialog.tsx",
      "components/feed/FeedView.tsx",
      "components/friends/FriendsDialog.tsx",
      "components/live/LiveHostScreen.tsx",
      "components/live/LiveRecordings.tsx",
      "components/live/LiveViewerScreen.tsx",
      "components/media/PhotoEditor.tsx",
      "components/moderation/ReportDialog.tsx",
      "components/notifications/NotificationsDialog.tsx",
      "components/organize/FoldersDialog.tsx",
      "components/organize/MessageListDialog.tsx",
      "components/profile/ProfileSettingsDialog.tsx",
      "components/profile/StatusDialog.tsx",
      "components/stories/CreateStoryDialog.tsx",
      "components/stories/StoryViewer.tsx",
    ];

    // Guards the test itself: a renamed file must not pass silently.
    expect(onDemand.filter((file) => !existsSync(path.join(SRC, file)))).toEqual([]);
    expect(onDemand.filter((file) => files.includes(file))).toEqual([]);
  });

  it("downloads the app together with the page, not after it", () => {
    expect(loadedWith("app/page.tsx").files).toContain("components/app/ChatApp.tsx");
  });

  it("signs people in without loading the Supabase client first", () => {
    for (const page of ["app/auth/login/page.tsx", "app/auth/signup/page.tsx"]) {
      expect(loadedWith(page).files).not.toContain("lib/supabase/client.ts");
    }
  });
});
