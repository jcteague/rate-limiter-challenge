import eslintComments from "@eslint-community/eslint-plugin-eslint-comments/configs";
import eslint from "@eslint/js";
import prettierConfig from "eslint-config-prettier";
import { defineConfig } from "eslint/config";
import sonarjs from "eslint-plugin-sonarjs";
import tseslint from "typescript-eslint";

// Thresholds are documented in CLAUDE.md ("Code metrics"). complexity and
// sonarjs/cognitive-complexity are repeated in .fallowrc.json for the CRAP check; change all three together.
const COUNT_CODE_ONLY = { skipBlankLines: true, skipComments: true };

export default defineConfig(
  { ignores: ["dist/", "coverage/", "node_modules/", ".fallow/"] },
  eslint.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    name: "typescript",
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["*.js"] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      "no-restricted-exports": [
        "error",
        { restrictDefaultExports: { direct: true, named: true, defaultFrom: true } },
      ],
    },
  },
  {
    name: "foundations",
    plugins: { sonarjs },
    rules: {
      complexity: ["error", 10],
      "sonarjs/cognitive-complexity": ["error", 15],
      "max-lines-per-function": ["error", { max: 40, ...COUNT_CODE_ONLY }],
      "max-lines": ["error", { max: 250, ...COUNT_CODE_ONLY }],
      "max-depth": ["error", 3],
      "max-params": ["error", 3],
    },
  },
  {
    name: "foundations: suppressions",
    linterOptions: { reportUnusedDisableDirectives: "error" },
    plugins: eslintComments.recommended.plugins,
    rules: {
      // Each eslint-disable names its rule and gives a reason after "--".
      "@eslint-community/eslint-comments/no-unlimited-disable": "error",
      "@eslint-community/eslint-comments/require-description": "error",
      "@eslint-community/eslint-comments/disable-enable-pair": "error",
      "@eslint-community/eslint-comments/no-unused-enable": "error",
      // no-restricted-imports carries the architecture checks, so it cannot be suppressed.
      "@eslint-community/eslint-comments/no-restricted-disable": ["error", "no-restricted-imports"],
      "@typescript-eslint/ban-ts-comment": [
        "error",
        { "ts-ignore": true, "ts-nocheck": true, "ts-expect-error": "allow-with-description" },
      ],
    },
  },
  {
    name: "architecture",
    files: ["src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/test/**", "**/scripts/**"],
              message: "Application code must not import tests or tooling scripts.",
            },
          ],
        },
      ],
    },
  },
  {
    name: "foundations: tests",
    files: ["test/**/*.ts"],
    rules: { "max-lines-per-function": "off" },
  },
  {
    name: "L4",
    files: ["test/**/*.ts"],
    rules: {
      // Warning while L4 is leading. Fake our own collaborators by injecting them, not by mocking modules.
      "no-restricted-syntax": [
        "warn",
        {
          selector:
            "CallExpression[callee.object.name='vi'][callee.property.name=/^(mock|doMock)$/][arguments.0.value=/^\\./]",
          message: "Don't mock our own modules; inject a named fake instead.",
        },
        {
          selector:
            "CallExpression[callee.object.name='vi'][callee.property.name=/^(mock|doMock)$/][arguments.0.source.value=/^\\./]",
          message: "Don't mock our own modules; inject a named fake instead.",
        },
      ],
    },
  },
  {
    name: "tool configs",
    files: ["*.config.ts", "*.config.js"],
    rules: { "no-restricted-exports": "off" },
  },
  prettierConfig,
);
