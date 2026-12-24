import { createServer, preview } from "vite";
import { localMathJaxRuntime } from "../scripts/mathjax-runtime-plugin.mjs";

export default async function startTestServer() {
  if (process.env.SHULI_TEST_DIST === "1") {
    // Serve the release as static files; dev transforms can resolve dormant
    // legacy imports that the deployed browser never executes.
    const server = await preview({ configFile: false, root: process.cwd(), preview: { host: "127.0.0.1", port: 4173, strictPort: true } });
    return async () => new Promise(resolve => server.httpServer.close(resolve));
  }
  const server = await createServer({
    configFile: false,
    plugins: [localMathJaxRuntime()],
    root: process.cwd(),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 4173, strictPort: true },
  });
  await server.listen();
  return async () => server.close();
}
