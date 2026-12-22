import path from "node:path";
import { fileURLToPath } from "node:url";

import { configDefaults, defineConfig } from "vitest/config";
import { loadEnv } from "vite";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

// Load environment variables from apps/web/.env.local
const env = loadEnv("development", rootDir, "");

Object.assign(process.env, env);

/**
 * Tests that read and write the real Supabase project in .env.local
 * (accounts, conversations, messages). `vitest run` runs them with
 * the rest; CI runs only the "unit" project, so pull requests never
 * write to the live database.
 */
export const INTEGRATION_TESTS = [
  "src/app/api/auth/login/route.test.ts",
  "src/app/api/conversations/*/messages/route.test.ts",
];

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(rootDir, "src"),
    },
  },

  test: {
    environment: "jsdom",
    projects: [
      {
        extends: true,
        test: { name: "unit", exclude: [...configDefaults.exclude, ...INTEGRATION_TESTS] },
      },
      {
        extends: true,
        test: { name: "integration", include: INTEGRATION_TESTS },
      },
    ],
  },
});
