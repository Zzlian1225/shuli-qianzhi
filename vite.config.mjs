import { cpSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import { localMathJaxRuntime } from "./scripts/mathjax-runtime-plugin.mjs";

const root = process.cwd();
const output = resolve(root, "dist");

const runtimeFiles = [
  "app.js",
  "account-access.js",
  "bounty.js",
  "experience.js",
  "home-scene.js",
  "courier.js",
  "community-reviews.js",
  "focus-timer.js",
  "learning-workspace.js",
  "mobile-starfield.js",
  "learning-cosmos.js",
  "learning-universe-archive.js",
  "material-reader.js",
  "materials-harbor.js",
  "material-submit.js",
  "math-fallback.js",
  "motion.js",
  "shuli-runtime-config.js",
  "navigation.js",
  "theme.js",
  "questions.json",
  "real-analysis-questions.json",
  "data-analysis-questions.json",
  "postgraduate-math-questions.json",
  "question-bank-verified.json",
  "control-questions.json",
  "real-analysis-materials.json",
  "data-analysis-materials.json",
  "university-physics-materials.json",
  "modern-history-materials.json",
  "postgraduate-math-materials.json",
  "obsidian-math-materials.json",
  "LICENSE",
  "NOTICE",
  "TRADEMARKS.md",
];

function copyRuntimeFile(relativeSource, relativeTarget = relativeSource) {
  const source = resolve(root, relativeSource);
  if (!existsSync(source)) return;
  const target = resolve(output, relativeTarget);
  mkdirSync(resolve(target, ".."), { recursive: true });
  copyFileSync(source, target);
}

function copyShuliRuntime() {
  return {
    name: "copy-shuli-runtime",
    closeBundle() {
      runtimeFiles.forEach((file) => copyRuntimeFile(file));
      ["assets", "styles", "src/core"].forEach((directory) => {
        const source = resolve(root, directory);
        if (existsSync(source)) cpSync(source, resolve(output, directory), { recursive: true });
      });
      const excalidrawFonts = resolve(root, "node_modules/@excalidraw/excalidraw/dist/prod/fonts");
      if (existsSync(excalidrawFonts)) cpSync(excalidrawFonts, resolve(output, "vendor/excalidraw/fonts"), { recursive: true });
    },
  };
}

export default defineConfig({
  root,
  base: "/",
  publicDir: false,
  server: { fs: { deny: ["**/server-data/**", "**/.env*", "**/.git/**", "**/*.{pem,key,sqlite,db}", "**/backend/**"] } },
  plugins: [copyShuliRuntime(), localMathJaxRuntime()],
  build: {
    outDir: output,
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        index: resolve(root, "index.html"),
        magicNotebook: resolve(root, "magic-notebook.html"),
        workbench: resolve(root, "workspace.html"),
        source: resolve(root, "source.html"),
        materialReader: resolve(root, "material-reader.html"),
        materialSubmit: resolve(root, "material-submit.html"),
        bounty: resolve(root, "bounty.html"),
        printBook: resolve(root, "print-book.html"),
      },
    },
  },
});
