import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import js from "@eslint/js";
import globals from "globals";

const eslintConfig = [
  js.configs.recommended,
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.es2021,
      },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": "off",
      "@typescript-eslint/no-explicit-any": "off",
      // Neue Regeln aus react-hooks 7.x werden auf "warn" zurueckgestuft,
      // damit bestehender Code ohne weitreichendes Refactoring lint-konform bleibt
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/set-state-in-render": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "react-hooks/incompatible-library": "warn",
      "react-hooks/error-boundaries": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/static-components": "warn",
      "react-hooks/use-memo": "warn",
      "react-hooks/component-hook-factories": "warn",
      "react-hooks/no-deriving-state-in-effects": "warn",
      "react-hooks/memoized-effect-dependencies": "warn",
      "react-hooks/exhaustive-deps": "warn",
      // Bestehende Verstoesse werden auf "warn" gesetzt, damit der vorhandene
      // Codebase-Stand ohne grosse Refaktorierung lint-konform durchlaeuft
      "prefer-const": "warn",
      "react/no-unescaped-entities": "warn",
      "@typescript-eslint/no-require-imports": "warn",
      // ESLint 10 / @eslint/js 10 introduced these in "recommended". They
      // flag pre-existing code (dead assignments, rethrown errors without
      // `cause`); keep them visible without failing `npm run lint`.
      "preserve-caught-error": "warn",
      "no-useless-assignment": "warn",
    },
  },
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "public/**",
      "dist/**",
      "build/**",
      "next-env.d.ts",
    ],
  },
];

export default eslintConfig;
