import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { z } from "zod";
import { reportQuery, resourceId, type Choice } from "../shared/contracts.ts";
import { AppError, DevOps, organizationName } from "./devops.ts";
import { generateReport } from "./report.ts";

type Cached = { expires: number; values: Choice[] };
type Session = { org: string; api: DevOps; expires: number; cache: Map<string, Cached>; stop: AbortController };
const sessionLife = 30 * 60_000;
const cacheLife = 5 * 60_000;
const cookie = "__Host-release-session";
const cookieFlags = "Path=/; Secure; HttpOnly; SameSite=Strict";
const connectForm = z.object({ organization: z.string(), pat: z.string().trim().min(1).max(4096) });

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}
async function body(req: IncomingMessage): Promise<unknown> {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") throw new AppError(415, "Send a JSON request.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 16_384) throw new AppError(413, "Request too large.");
    chunks.push(bytes);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new AppError(400, "Invalid JSON request."); }
}
function getId(url: URL, name: string) {
  const id = resourceId.safeParse(url.searchParams.get(name));
  if (!id.success) throw new AppError(400, `Select a valid ${name}.`);
  return id.data;
}
const contentTypes: Record<string, string> = { html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css", svg: "image/svg+xml" };

export function createLocalServer(options: { webRoot: string; fetcher?: typeof fetch }) {
  const sessions = new Map<string, Session>();
  const forget = (key: string) => {
    sessions.get(key)?.stop.abort();
    sessions.delete(key);
  };
  const sweep = setInterval(() => {
    for (const [key, session] of sessions) if (session.expires <= Date.now()) forget(key);
  }, 60_000).unref();

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'self'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
    const port = req.socket.localPort;
    const host = req.headers.host ?? "";
    const allowed = ["localhost", "127.0.0.1"].some((h) => host === `${h}:${port}` || (port === 80 && host === h));
    if (!allowed) throw new AppError(403, "Use the localhost address to access this application.");
    const origin = new URL(`http://${host}`).origin;
    const url = new URL(req.url ?? "/", origin);
    if (url.origin !== origin || (req.method !== "GET" && req.headers.origin !== origin)) {
      throw new AppError(403, "This request must come from the local application.");
    }

    if (!url.pathname.startsWith("/api/")) {
      const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      if (req.method !== "GET" || !/^(?:index\.html|mark\.svg|assets\/[\w-]+\.(?:js|css))$/.test(file)) throw new AppError(404, "Page not found.");
      let bytes: Buffer;
      try { bytes = await readFile(join(options.webRoot, file)); }
      catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") throw new AppError(404, "Application asset not found. Refresh the page or restart the app with npm start.");
        throw error;
      }
      res.writeHead(200, { "Content-Type": contentTypes[file.split(".").pop()!]! });
      res.end(bytes);
      return;
    }

    const cancel = new AbortController();
    res.once("close", () => { if (!res.writableEnded) cancel.abort(); });
    const key = (req.headers.cookie ?? "").split(/;\s*/).find((v) => v.startsWith(`${cookie}=`))?.slice(cookie.length + 1) ?? "";
    let session = sessions.get(key);
    if (session && session.expires <= Date.now()) { forget(key); session = undefined; }
    if (session) session.expires = Date.now() + sessionLife;
    const route = `${req.method} ${url.pathname}`;
    if (route === "GET /api/session") return json(res, 200, { organization: session?.org ?? null });
    if (route === "DELETE /api/session") {
      forget(key);
      res.setHeader("Set-Cookie", `${cookie}=; ${cookieFlags}; Max-Age=0`);
      return json(res, 200, { organization: null });
    }
    if (route === "POST /api/session") {
      const credentials = connectForm.safeParse(await body(req));
      if (!credentials.success) throw new AppError(400, "Enter an organization and a PAT.");
      const org = organizationName(credentials.data.organization);
      const api = new DevOps(org, credentials.data.pat, options.fetcher);
      const projects = await api.projects(cancel.signal);
      cancel.signal.throwIfAborted();
      const id = randomBytes(32).toString("hex");
      forget(key);
      sessions.set(id, { org, api, expires: Date.now() + sessionLife, stop: new AbortController(),
        cache: new Map([["projects", { expires: Date.now() + cacheLife, values: projects }]]) });
      res.setHeader("Set-Cookie", `${cookie}=${id}; ${cookieFlags}`);
      return json(res, 200, { organization: org });
    }
    if (!session) throw new AppError(401, "Your local session has ended. Disconnect and reconnect with your PAT.");
    const { api, cache } = session;
    const signal = AbortSignal.any([cancel.signal, session.stop.signal]);
    async function metadata(key: string, load: () => Promise<Choice[]>) {
      const cached = cache.get(key);
      if (cached && cached.expires > Date.now()) return json(res, 200, cached.values);
      const values = await load();
      cache.set(key, { values, expires: Date.now() + cacheLife });
      return json(res, 200, values);
    }
    if (route === "GET /api/projects") return metadata("projects", () => api.projects(signal));
    if (route === "GET /api/repositories") {
      const project = getId(url, "project");
      return metadata(`repos:${project}`, () => api.repositories(project, signal));
    }
    if (route === "GET /api/branches") {
      const project = getId(url, "project"), repo = getId(url, "repository");
      return metadata(`refs:${project}:${repo}`, () => api.branches(project, repo, signal));
    }
    if (route === "POST /api/report") {
      const query = reportQuery.safeParse(await body(req));
      if (!query.success) throw new AppError(400, "Select a project, repository, branch, at least one type, and an ordered UTC date range.");
      return json(res, 200, await generateReport(api, query.data, signal));
    }
    throw new AppError(404, "Endpoint not found.");
  }
  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      if (res.destroyed || res.writableEnded) return;
      const known = error instanceof AppError;
      json(res, known ? error.status : 500, { error: known ? error.message : "The local service could not complete the request. Please retry." });
    });
  });
  server.once("close", () => { clearInterval(sweep); for (const key of sessions.keys()) forget(key); });
  return server;
}
