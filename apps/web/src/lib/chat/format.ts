/* ============================================================
 * MESSAGE FORMATTING
 *
 * A tiny, safe subset of Markdown, parsed into a tree (never
 * into HTML strings):
 *   **bold**   *italic*  _italic_   ~~strike~~
 *   `code`     ```code block```     https://auto.links
 * ============================================================ */

export type FormatNode =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "codeblock"; text: string }
  | { type: "link"; href: string; text: string }
  | { type: "bold" | "italic" | "strike"; children: FormatNode[] };

const CODE_BLOCK = /```(?:[a-z0-9+#-]{1,20}\n)?([\s\S]*?)```/gi;

/** A URL ends before trailing punctuation like "." or ")". */
export const URL_PATTERN = /https?:\/\/[^\s<>"]+[^\s<>".,:;'!?)\]}]/i;

interface InlineRule {
  type: "code" | "link" | "bold" | "strike" | "italic";
  pattern: RegExp;
  /** Index of the capture group holding the inner text. */
  group: number;
  /** Length of a leading context group that is not part of the token. */
  prefix?: number;
}

const INLINE_RULES: InlineRule[] = [
  { type: "code", pattern: /`([^`\n]+)`/, group: 1 },
  { type: "link", pattern: new RegExp(`(${URL_PATTERN.source})`, "i"), group: 1 },
  { type: "bold", pattern: /\*\*(?=\S)([\s\S]*?\S)\*\*/, group: 1 },
  { type: "strike", pattern: /~~(?=\S)([\s\S]*?\S)~~/, group: 1 },
  { type: "italic", pattern: /(^|[^\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/, group: 2, prefix: 1 },
  { type: "italic", pattern: /(^|[^\w])_(?=[^\s_])([^_\n]*?[^\s_])_(?!\w)/, group: 2, prefix: 1 },
];

const MAX_DEPTH = 4;

function pushText(nodes: FormatNode[], text: string) {
  if (!text) {
    return;
  }

  const last = nodes.at(-1);

  if (last?.type === "text") {
    last.text += text;
  } else {
    nodes.push({ type: "text", text });
  }
}

function parseInline(text: string, depth: number): FormatNode[] {
  const nodes: FormatNode[] = [];
  let rest = text;

  while (rest) {
    let best: { rule: InlineRule; match: RegExpExecArray; start: number } | null = null;

    if (depth < MAX_DEPTH) {
      for (const rule of INLINE_RULES) {
        const match = rule.pattern.exec(rest);

        if (!match) {
          continue;
        }

        const start = match.index + (rule.prefix ? match[rule.prefix].length : 0);

        if (!best || start < best.start) {
          best = { rule, match, start };
        }
      }
    }

    if (!best) {
      pushText(nodes, rest);
      break;
    }

    const { rule, match, start } = best;
    const end = match.index + match[0].length;
    const inner = match[rule.group];

    pushText(nodes, rest.slice(0, start));

    if (rule.type === "code") {
      nodes.push({ type: "code", text: inner });
    } else if (rule.type === "link") {
      nodes.push({ type: "link", href: inner, text: inner });
    } else {
      nodes.push({ type: rule.type, children: parseInline(inner, depth + 1) });
    }

    rest = rest.slice(end);
  }

  return nodes;
}

/** Parse message text into formatting nodes. */
export function parseFormatting(text: string): FormatNode[] {
  const nodes: FormatNode[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(CODE_BLOCK)) {
    const start = match.index ?? 0;

    for (const node of parseInline(text.slice(lastIndex, start), 0)) {
      if (node.type === "text") pushText(nodes, node.text);
      else nodes.push(node);
    }

    nodes.push({ type: "codeblock", text: match[1].replace(/^\n|\n$/g, "") });
    lastIndex = start + match[0].length;
  }

  for (const node of parseInline(text.slice(lastIndex), 0)) {
    if (node.type === "text") pushText(nodes, node.text);
    else nodes.push(node);
  }

  return nodes;
}

/** Text without formatting marks (for previews and notifications). */
export function stripFormatting(text: string): string {
  const flatten = (nodes: FormatNode[]): string =>
    nodes
      .map((node) => ("children" in node ? flatten(node.children) : node.text))
      .join("");

  return flatten(parseFormatting(text));
}

/** The first http(s) URL outside code, or null. */
export function findFirstUrl(text: string): string | null {
  const search = (nodes: FormatNode[]): string | null => {
    for (const node of nodes) {
      if (node.type === "link") return node.href;
      if ("children" in node) {
        const found = search(node.children);
        if (found) return found;
      }
    }
    return null;
  };

  return search(parseFormatting(text));
}
