// frontend/eslint.config.mjs
import { FlatCompat } from "@eslint/eslintrc";
import typescriptEslintPlugin from "@typescript-eslint/eslint-plugin";

const compat = new FlatCompat({ baseDirectory: import.meta.dirname });

export default [
  ...compat.extends("next/core-web-vitals"),
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: {
      "@typescript-eslint": typescriptEslintPlugin,
    },
    rules: {
      "react/no-unknown-property": "off",
      "@typescript-eslint/no-explicit-any": "warn",
      "react-hooks/exhaustive-deps": [
        "warn",
        { additionalHooks: "^useIsomorphicLayoutEffect$" },
      ],
    },
  },
  { ignores: ["src/modules/**", ".next/**", "node_modules/**"] },
];
