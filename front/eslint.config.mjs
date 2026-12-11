import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import js from "@eslint/js";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const __dirname = dirname(fileURLToPath(import.meta.url));

const FETCH_GLOBAL = {
  name: "fetch",
  message: "Aucun appel fetch direct dans l'UI : passez par src/api/client.ts.",
};

const FETCH_PROPERTIES = [
  {
    object: "window",
    property: "fetch",
    message: "Aucun appel window.fetch direct dans l'UI : passez par src/api/client.ts.",
  },
  {
    object: "globalThis",
    property: "fetch",
    message: "Aucun appel globalThis.fetch direct dans l'UI : passez par src/api/client.ts.",
  },
];

// SCRUM-53 / ADR 0002 : le jeton reste en mémoire (state React), jamais dans un stockage persistant
const STORAGE_MESSAGE =
  "Stockage navigateur interdit (ADR 0002) : le jeton et les données de session restent en mémoire.";
const STORAGE_GLOBALS = ["localStorage", "sessionStorage", "indexedDB"].map((name) => ({
  name,
  message: STORAGE_MESSAGE,
}));
const STORAGE_PROPERTIES = [
  ...["window", "globalThis", "self"].flatMap((object) =>
    ["localStorage", "sessionStorage", "indexedDB"].map((property) => ({
      object,
      property,
      message: STORAGE_MESSAGE,
    })),
  ),
  { object: "document", property: "cookie", message: STORAGE_MESSAGE },
];

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "storybook-static/**",
      "public/mockServiceWorker.js",
      "src/api/generated/**",
      "next-env.d.ts",
    ],
  },
  js.configs.recommended,
  ...nextVitals,
  ...nextTs,
  {
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: __dirname,
      },
    },
    rules: {
      // Critère Atelier 6 : aucun appel `fetch` hors de la couche unique `src/api/`
      "no-restricted-globals": ["error", FETCH_GLOBAL, ...STORAGE_GLOBALS],
      "no-restricted-properties": ["error", ...FETCH_PROPERTIES, ...STORAGE_PROPERTIES],
      // SCRUM-53 : aucun HTML brut injecté (React échappe déjà tout le texte rendu)
      "react/no-danger": "error",
      // SCRUM-53 : aucune donnée sensible dans la console du navigateur
      "no-console": ["error", { allow: ["warn", "error"] }],
      // Source de vérité unique pour les icônes : passer par src/components/ui/Icon.tsx
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "lucide-react",
              message:
                "Importez les icônes depuis @/components/ui/Icon plutôt que directement depuis lucide-react.",
            },
          ],
        },
      ],
    },
  },
  {
    // Seule la couche HTTP unique (et les tests dédiés) a le droit d'appeler fetch
    files: ["src/api/http.ts", "src/api/server.ts"],
    rules: {
      "no-restricted-globals": ["error", ...STORAGE_GLOBALS],
      "no-restricted-properties": ["error", ...STORAGE_PROPERTIES],
    },
  },
  {
    // Les tests peuvent espionner fetch / le stockage et journaliser librement
    files: ["src/test/**/*.{ts,tsx}", "**/*.stories.{ts,tsx}", "src/mocks/**"],
    rules: {
      "no-restricted-globals": "off",
      "no-restricted-properties": "off",
      "no-console": "off",
    },
  },
  {
    // Seul le composant Design System Icon.tsx a le droit d'importer lucide-react
    files: ["src/components/ui/Icon.tsx"],
    rules: {
      "no-restricted-imports": "off",
    },
  },
];

export default eslintConfig;
