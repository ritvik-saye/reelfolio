// Local dev server: serves public/ and routes /api/scrape and /api/ig/* to the same handlers Vercel uses.
// Works on Node 18+. Reads APIFY_TOKEN from .env in this folder.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { handleScrape } from "./lib/scrape.js";
import { handleInstagram } from "./lib/instagram.js";

const root = fileURLToPath(new URL(".", import.meta.url));
const envFile = join(root, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith("#") && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}

const types = { ".html": "text/html", ".css": "text/css", ".mjs": "text/javascript", ".js": "text/javascript", ".svg": "image/svg+xml" };
const port = Number(process.env.PORT || 4173);

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1:" + port);
    const handler = url.pathname === "/api/scrape" ? handleScrape : url.pathname.startsWith("/api/ig/") ? handleInstagram : null;
    if (handler) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const init = { method: req.method, headers: req.headers };
      if (!["GET", "HEAD"].includes(req.method)) init.body = Buffer.concat(chunks);
      const result = await handler(new Request(url, init), process.env);
      const headers = Object.fromEntries(result.headers);
      const cookies = result.headers.getSetCookie?.() || [];
      if (cookies.length) headers["set-cookie"] = cookies;
      res.writeHead(result.status, headers);
      return res.end(Buffer.from(await result.arrayBuffer()));
    }
    const file = normalize(join(root, "public", url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname)));
    if (!file.startsWith(join(root, "public")) || !types[extname(file)]) { res.writeHead(404); return res.end("Not found"); }
    const body = await readFile(file).catch(() => null);
    if (!body) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": types[extname(file)] + "; charset=utf-8", "Cache-Control": "no-store" });
    res.end(body);
  } catch (err) {
    res.writeHead(500); res.end("Request failed");
  }
}).listen(port, "127.0.0.1", () => console.log("Reelfolio at http://127.0.0.1:" + port + (process.env.APIFY_TOKEN ? "" : "  (APIFY_TOKEN not set: public lookups disabled)") + (process.env.IG_APP_ID ? "" : "  (IG_APP_ID not set: Instagram login disabled)")));
