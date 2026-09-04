import next from "eslint-config-next";

export default [
  ...next(),
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "react/no-unknown-property": "off",
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
  { ignores: ["src/modules/**", ".next/**", "node_modules/**"] },
];
