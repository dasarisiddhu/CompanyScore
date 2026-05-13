// packages/config/eslint-base.js
//
// Shared ESLint config — extend in each workspace:
//
//   // apps/agent/.eslintrc.js
//   module.exports = {
//     ...require("@companyscore/config/eslint-base"),
//     parserOptions: { project: "./tsconfig.json" },
//   };

/** @type {import("eslint").Linter.Config} */
module.exports = {
  parser: "@typescript-eslint/parser",

  plugins: [
    "@typescript-eslint",
  ],

  extends: [
    "eslint:recommended",
    "plugin:@typescript-eslint/recommended",
    "plugin:@typescript-eslint/recommended-requiring-type-checking",
  ],

  rules: {
    // ── TypeScript ───────────────────────────────────────────────────────────
    "@typescript-eslint/no-explicit-any":          "warn",
    "@typescript-eslint/no-unused-vars":           ["error", { argsIgnorePattern: "^_" }],
    "@typescript-eslint/no-floating-promises":     "error",
    "@typescript-eslint/await-thenable":           "error",
    "@typescript-eslint/no-misused-promises":      "error",
    "@typescript-eslint/consistent-type-imports":  ["warn", { prefer: "type-imports" }],
    "@typescript-eslint/no-non-null-assertion":    "warn",

    // ── General ──────────────────────────────────────────────────────────────
    "no-console":   ["warn", { allow: ["warn", "error", "info"] }],
    "no-debugger":  "error",
    "eqeqeq":       ["error", "always"],
    "prefer-const": "error",
    "no-var":       "error",

    // ── Relaxed for agent scripts ─────────────────────────────────────────────
    "@typescript-eslint/no-unsafe-assignment":  "warn",
    "@typescript-eslint/no-unsafe-member-access":"warn",
    "@typescript-eslint/no-unsafe-call":        "warn",
    "@typescript-eslint/no-unsafe-return":      "warn",
  },

  ignorePatterns: [
    "node_modules/",
    "dist/",
    ".next/",
    "*.js",
    "*.mjs",
    "*.cjs",
  ],
};