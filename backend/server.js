const http = require("node:http");
const path = require("node:path");

const { createApp } = require("./lib/app");

const port = Number(process.env.PORT || process.env.SHULI_API_PORT || 8080);
const dataDir = process.env.SHULI_DATA_DIR || path.join(__dirname, "..", "server-data");
const contentDir = process.env.SHULI_CONTENT_DIR || path.join(__dirname, "..");

if (!process.env.SHULI_SESSION_SECRET || process.env.SHULI_SESSION_SECRET.length < 32) {
  throw new Error("Set SHULI_SESSION_SECRET or run npm run dev:full for a local demo.");
}

const app = createApp({ dataDir, contentDir });
const server = http.createServer(app);

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  // Long-lived event streams must finish before server.close can drain.
  app.stopWorkbenchStreams();
  server.close(async () => {
    await app.close?.();
    console.log(`Shuli Qianzhi API stopped after ${signal}`);
    process.exit(0);
  });
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));

server.listen(port, "127.0.0.1", () => {
  console.log(`Shuli Qianzhi API listening on http://127.0.0.1:${port}`);
  console.log(`Magic Notebook database: ${app.magicNotebookDatabase ? "ready" : "unavailable"}`);
  console.log(`Focus database: ${app.focusDatabase ? "ready" : "unavailable"}`);
});
