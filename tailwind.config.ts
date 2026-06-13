import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        mono: [
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "Consolas",
          "monospace",
        ],
      },
      colors: {
        // Diff highlight palette (used by the context inspector)
        diff: {
          added: "#0f3d2e",
          removed: "#3d1414",
          changed: "#3d3410",
        },
      },
    },
  },
  plugins: [],
};

export default config;
