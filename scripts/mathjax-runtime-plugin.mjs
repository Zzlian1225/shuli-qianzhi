import { cpSync, mkdirSync, copyFileSync } from "node:fs";
import { resolve } from "node:path";

// Keep the existing MathJax 3 renderer, but host components and fonts together.
export function localMathJaxRuntime() {
  let root;
  let outDir;
  return {
    name: "local-mathjax-runtime",
    configResolved(config) { root = config.root; outDir = resolve(root, config.build.outDir); },
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url?.startsWith("/vendor/mathjax/")) req.url = req.url.replace("/vendor/mathjax/", "/node_modules/mathjax/es5/");
        if (req.url?.startsWith("/vendor/excalidraw/fonts/")) req.url = req.url.replace("/vendor/excalidraw/fonts/", "/node_modules/@excalidraw/excalidraw/dist/prod/fonts/");
        next();
      });
    },
    closeBundle() {
      const target = resolve(outDir, "vendor/mathjax");
      mkdirSync(target, { recursive: true });
      cpSync(resolve(root, "node_modules/mathjax/es5"), target, { recursive: true });
      copyFileSync(resolve(root, "node_modules/mathjax/LICENSE"), resolve(target, "LICENSE"));
    },
  };
}
