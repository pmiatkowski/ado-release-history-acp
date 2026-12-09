import { access } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLocalServer } from "./app.ts";

async function start() {
  const port = Number(process.env.REPORT_PORT ?? "8443");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("REPORT_PORT must be a port number from 1 to 65535.");
  const webRoot = fileURLToPath(new URL("../../dist/client/", import.meta.url));
  try { await access(join(webRoot, "index.html")); } catch { throw new Error("The UI is not built. Run npm start from the project directory."); }
  const server = createLocalServer({ webRoot });
  server.on("error", (error: NodeJS.ErrnoException) => {
    console.error(`Could not listen on 127.0.0.1:${port} (${error.code}). Set REPORT_PORT to use another local port.`);
    process.exitCode = 1;
  });
  server.listen(port, "127.0.0.1", () => console.info(`Merged User Stories Report: http://localhost:${port}`));
}
start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Could not start the local service.");
  process.exitCode = 1;
});
