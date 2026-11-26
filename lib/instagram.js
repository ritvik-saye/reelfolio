// "Log in with Instagram" (Instagram API with Instagram Login) so people can export
// every comment and reply on their OWN Reels for free, without Apify.
// Routes (all under /api/ig/):
//   GET  login     -> redirect to Instagram's consent screen
//   GET  callback  -> exchange code for a token, store it in an encrypted HttpOnly cookie
//   GET  status    -> {configured, connected, username}
//   POST logout    -> clear the cookie
//   POST find      {code}            -> {mediaId, permalink, total} for one of the user's posts
//   POST comments  {mediaId, after}  -> one page (max 50) of top-level comments plus inline replies
//   POST replies   {commentId, after}-> one more page of replies for a comment
// The browser drives pagination one page per request, so no single function call runs long.
import { webcrypto as crypto } from "node:crypto";
import { parsePostLink } from "../public/links.mjs";

const GRAPH = "https://graph.instagram.com/v27.0";
const SCOPES = "instagram_business_basic,instagram_business_manage_comments";
const COMMENT_FIELDS = "id,text,timestamp,username,like_count,parent_id";
const SESSION = "rf_session", STATE = "rf_state";

const json = (body, status = 200, cookies = []) => {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(JSON.stringify(body), { status, headers });
};
const redirect = (location, cookies = []) => {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
};
const cookie = (req, name, value, maxAge) =>
  `${name}=${value}; Max-Age=${maxAge}; Path=/api/ig; HttpOnly; SameSite=Lax` + (new URL(req.url).protocol === "https:" ? "; Secure" : "");
const readCookie = (req, name) =>
  (req.headers.get("cookie") || "").split(/;\s*/).find(x => x.startsWith(name + "="))?.slice(name.length + 1);

function config(env, req) {
  const appId = (env.IG_APP_ID || "").trim(), secret = (env.IG_APP_SECRET || "").trim();
  const redirectUri = (env.IG_REDIRECT_URI || "").trim() || new URL("/api/ig/callback", req.url).href;
  return { appId, secret, redirectUri, ready: Boolean(appId && secret) };
}

// --- encrypted session cookie (AES-GCM, key derived from the app secret) ---
const b64 = buf => Buffer.from(buf).toString("base64url");
const unb64 = str => new Uint8Array(Buffer.from(str, "base64url"));
async function key(secret) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("reelfolio-session/" + secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function seal(data, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(secret), new TextEncoder().encode(JSON.stringify(data)));
  return b64(iv) + "." + b64(cipher);
}
async function session(req, cfg) {
  const value = readCookie(req, SESSION);
  if (!value || !cfg.secret) return null;
  try {
    const [iv, cipher] = value.split(".");
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await key(cfg.secret), unb64(cipher));
    const data = JSON.parse(new TextDecoder().decode(plain));
    return data.until > Date.now() && data.token ? data : null;
  } catch { return null; }
}

// --- Graph API ---
class GraphError extends Error {}
async function graph(path, token, params = {}) {
  const url = new URL(GRAPH + path);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== "") url.searchParams.set(k, v);
  url.searchParams.set("access_token", token);
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const code = data.error?.code;
    const err = new GraphError(
      code === 190 ? "Your Instagram login expired. Log in again." :
      [4, 17, 32, 613].includes(code) ? "Instagram's rate limit was reached. Wait a few minutes and try again." :
      code === 10 || code === 200 ? "Instagram didn't grant comment access. Log out, log in again and allow comment access." :
      "Instagram couldn't return this data" + (data.error?.message ? ": " + data.error.message : "."));
    err.status = code === 190 ? 401 : code === 10 || code === 200 ? 403 : [4, 17, 32, 613].includes(code) ? 429 : 502;
    err.expired = code === 190;
    throw err;
  }
  return data;
}
const nextCursor = data => (data.paging?.next ? data.paging.cursors?.after || null : null);
const row = (c, parentId, permalink) => ({
  username: String(c.username ?? c.from?.username ?? ""),
  text: String(c.text ?? ""),
  timestamp: String(c.timestamp ?? ""),
  likes: c.like_count == null ? "" : String(c.like_count),
  id: String(c.id),
  parent_id: String(parentId || c.parent_id || ""),
  comment_url: permalink ? permalink.replace(/\/?$/, "/") + "c/" + c.id + "/" : "",
});
const ID = /^\d{1,40}$/;
const CURSOR = /^[A-Za-z0-9_=-]{1,600}$/;

// --- route handlers ---
async function login(req, cfg) {
  const state = b64(crypto.getRandomValues(new Uint8Array(24)));
  const q = new URLSearchParams({ client_id: cfg.appId, redirect_uri: cfg.redirectUri, response_type: "code", scope: SCOPES, state, enable_fb_login: "0" });
  return redirect("https://www.instagram.com/oauth/authorize?" + q, [cookie(req, STATE, state, 600)]);
}

async function callback(req, cfg) {
  const url = new URL(req.url), clear = cookie(req, STATE, "", 0);
  const fail = reason => redirect("/?login=" + reason, [clear]);
  if (url.searchParams.get("error")) return fail("cancelled");
  const code = (url.searchParams.get("code") || "").replace(/#_$/, "");
  const state = readCookie(req, STATE);
  if (!code || !state || url.searchParams.get("state") !== state) return fail("failed");
  try {
    const form = new URLSearchParams({ client_id: cfg.appId, client_secret: cfg.secret, grant_type: "authorization_code", redirect_uri: cfg.redirectUri, code });
    const res = await fetch("https://api.instagram.com/oauth/access_token", { method: "POST", body: form });
    const body = await res.json().catch(() => ({}));
    const short = body.data?.[0]?.access_token || body.access_token;
    if (!res.ok || !short) return fail("failed");
    // Swap for a 60-day token so people don't have to log in every hour.
    let token = short, seconds = 3500;
    try {
      const ll = new URL("https://graph.instagram.com/access_token");
      ll.search = new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: cfg.secret, access_token: short });
      const long = await (await fetch(ll)).json();
      if (long.access_token) { token = long.access_token; seconds = Math.min(Number(long.expires_in) || 3500, 59 * 86400); }
    } catch {}
    const me = await graph("/me", token, { fields: "user_id,username" }).catch(() => ({}));
    const sealed = await seal({ token, username: me.username || "", until: Date.now() + seconds * 1000 }, cfg.secret);
    return redirect("/?login=ok", [clear, cookie(req, SESSION, sealed, seconds)]);
  } catch { return fail("failed"); }
}

async function find(token, body) {
  const { code } = parsePostLink(body.url);
  let after = null;
  for (let page = 0; page < 40; page++) { // up to 4,000 posts
    const data = await graph("/me/media", token, { fields: "id,shortcode,permalink,comments_count", limit: 100, after });
    const hit = (data.data || []).find(m => m.shortcode === code || (m.permalink || "").includes("/" + code));
    if (hit) return json({ mediaId: hit.id, permalink: hit.permalink || "", total: hit.comments_count ?? null });
    after = nextCursor(data);
    if (!after) break;
  }
  return json({ error: "That Reel isn't on the Instagram account you're logged in with.", notMine: true }, 404);
}

async function comments(token, body, replies) {
  if (!ID.test(String(body.mediaId)) || (body.after && !CURSOR.test(body.after))) return json({ error: "Invalid request." }, 400);
  const fields = COMMENT_FIELDS + (replies ? ",replies.limit(50){" + COMMENT_FIELDS + "}" : "");
  const data = await graph("/" + body.mediaId + "/comments", token, { fields, limit: 50, after: body.after });
  const permalink = typeof body.permalink === "string" && body.permalink.startsWith("https://www.instagram.com/") ? body.permalink : "";
  const rows = [], more = [];
  for (const c of data.data || []) {
    rows.push(row(c, "", permalink));
    for (const r of c.replies?.data || []) rows.push(row(r, c.id, permalink));
    const cursor = c.replies && nextCursor(c.replies);
    if (cursor) more.push({ commentId: String(c.id), after: cursor });
  }
  return json({ rows, more, after: nextCursor(data) });
}

async function moreReplies(token, body) {
  if (!ID.test(String(body.commentId)) || (body.after && !CURSOR.test(body.after))) return json({ error: "Invalid request." }, 400);
  const data = await graph("/" + body.commentId + "/replies", token, { fields: COMMENT_FIELDS, limit: 50, after: body.after });
  const permalink = typeof body.permalink === "string" && body.permalink.startsWith("https://www.instagram.com/") ? body.permalink : "";
  return json({ rows: (data.data || []).map(r => row(r, body.commentId, permalink)), after: nextCursor(data) });
}

/** Web-standard handler for /api/ig/<action>. */
export async function handleInstagram(req, env) {
  const action = new URL(req.url).pathname.replace(/^\/api\/ig\/?/, "").replace(/\/$/, "");
  const cfg = config(env, req);
  try {
    if (req.method === "GET") {
      if (action === "status") {
        const s = await session(req, cfg);
        return json({ configured: cfg.ready, connected: Boolean(s), username: s?.username || "" });
      }
      if (!cfg.ready) return json({ error: "Instagram login isn't set up on this site yet." }, 503);
      if (action === "login") return login(req, cfg);
      if (action === "callback") return callback(req, cfg);
      return json({ error: "Not found." }, 404);
    }
    if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
    // JSON-only POSTs + SameSite=Lax cookies block cross-site form posts.
    if (!(req.headers.get("content-type") || "").startsWith("application/json")) return json({ error: "Open Reelfolio to continue." }, 403);
    if (action === "logout") return json({ ok: true }, 200, [cookie(req, SESSION, "", 0)]);
    const s = await session(req, cfg);
    if (!s) return json({ error: "Log in with Instagram first.", loggedOut: true }, 401);
    const body = await req.json().catch(() => ({}));
    try {
      if (action === "find") return await find(s.token, body);
      if (action === "comments") return await comments(s.token, body, body.replies === true);
      if (action === "replies") return await moreReplies(s.token, body);
    } catch (err) {
      if (err instanceof GraphError) return json({ error: err.message, loggedOut: err.expired }, err.status, err.expired ? [cookie(req, SESSION, "", 0)] : []);
      if (err.message && action === "find") return json({ error: err.message }, 400);
      throw err;
    }
    return json({ error: "Not found." }, 404);
  } catch {
    return json({ error: "Couldn't reach Instagram. Please try again." }, 502);
  }
}
