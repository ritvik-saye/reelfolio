// Server-side Apify integration shared by the Vercel function (api/scrape.js) and the local server (serve.mjs).
// The flow is start-then-poll so large scrapes never hit a serverless function time limit:
//   POST /api/scrape {kind, url, limit, replies}  -> starts an Apify run, returns {runId}
//   GET  /api/scrape?run=<runId>&kind=<kind>      -> {status:"running", count} or {status:"done", rows}
import { parsePostLink, parseProfileLink } from "../public/links.mjs";

const APIFY = "https://api.apify.com/v2";
const ACTORS = {
  comments: "apify~instagram-comment-scraper",
  followers: "apify~instagram-followers-following-scraper",
};
const RUNNING = new Set(["READY", "RUNNING"]);
const PARTIAL = new Set(["TIMED-OUT", "TIMING-OUT", "ABORTED", "ABORTING"]);

const reply = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

function settings(env) {
  const token = (env.APIFY_TOKEN || "").trim();
  const max = Math.max(1, Number.parseInt(env.MAX_RESULTS, 10) || 5000);
  return { token, max };
}

async function apify(path, token, init = {}) {
  const res = await fetch(APIFY + path, {
    ...init,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) {
    const msg = data?.error?.message || "Apify returned HTTP " + res.status + ".";
    const err = Error(res.status === 401 ? "The Apify API key is invalid. Update APIFY_TOKEN." : msg);
    err.status = res.status === 401 || res.status === 403 || res.status === 402 ? res.status : 502;
    throw err;
  }
  return data;
}

function buildInput(body, max) {
  const kind = body?.kind;
  if (!Object.hasOwn(ACTORS, kind)) throw Object.assign(Error("Choose Reel comments or Followers."), { status: 400 });
  const requested = Number.parseInt(body.limit, 10);
  const limit = Math.min(max, Number.isFinite(requested) && requested > 0 ? requested : 100);
  try {
    if (kind === "comments") {
      const { url } = parsePostLink(body.url);
      const input = { directUrls: [url], resultsLimit: limit };
      if (body.replies === true) input.includeNestedComments = true;
      // maxItems caps what a pay-per-result actor can charge. Replies add extra rows, so leave it open then.
      return { kind, input, limit, maxItems: body.replies === true ? null : limit };
    }
    const username = parseProfileLink(body.url);
    return { kind, input: { usernames: [username], dataToScrape: "followers", resultsLimit: limit }, limit, maxItems: limit };
  } catch (err) {
    throw Object.assign(err, { status: 400 });
  }
}

const str = v => (v == null ? "" : String(v));

function toRows(kind, items) {
  const good = items.filter(x => x && !x.error && !x.errorDescription);
  const problems = items.filter(x => x && (x.error || x.errorDescription));
  if (kind === "comments") {
    const rows = good.filter(x => x.id != null).map(x => ({
      username: str(x.ownerUsername ?? x.owner?.username),
      text: str(x.text),
      timestamp: str(x.timestamp),
      likes: str(x.likesCount),
      id: str(x.id),
      parent_id: str(x.parentCommentId ?? (/\/c\/(\d+)/.exec(x.parentCommentUrl || "")?.[1])),
      comment_url: str(x.commentUrl),
    }));
    return { rows, problems };
  }
  const rows = good.filter(x => x.username).map(x => ({
    username: str(x.username),
    full_name: str(x.fullName),
    profile_url: "https://www.instagram.com/" + x.username + "/",
    is_verified: x.isVerified == null ? "" : x.isVerified ? "yes" : "no",
    is_private: x.isPrivate == null ? "" : x.isPrivate ? "yes" : "no",
    user_id: str(x.userId),
  }));
  return { rows, problems };
}

function problemMessage(kind, problems) {
  const p = problems[0] || {};
  const detail = p.errorDescription || (Array.isArray(p.requestErrorMessages) && p.requestErrorMessages[0]) || p.error;
  const base = kind === "comments" ? "No comments came back for this link." : "No followers came back for this profile.";
  return detail ? base + " Apify said: " + detail : base + " Check that it is public and try again.";
}

async function start(req, env) {
  const { token, max } = settings(env);
  if (!(req.headers.get("content-type") || "").startsWith("application/json")) return reply({ error: "Send JSON." }, 415);
  const body = await req.json().catch(() => null);
  let job;
  try { job = buildInput(body, max); } catch (err) { return reply({ error: err.message }, err.status || 400); }
  if (!token) return reply({ error: "The site owner hasn't set APIFY_TOKEN yet, so lookups are disabled." }, 503);
  const q = new URLSearchParams();
  if (job.maxItems) q.set("maxItems", String(job.maxItems));
  const run = await apify("/acts/" + ACTORS[job.kind] + "/runs?" + q, token, { method: "POST", body: JSON.stringify(job.input) });
  return reply({ runId: run.data.id, kind: job.kind, limit: job.limit });
}

async function check(req, env) {
  const { token } = settings(env);
  if (!token) return reply({ error: "The site owner hasn't set APIFY_TOKEN yet, so lookups are disabled." }, 503);
  const params = new URL(req.url).searchParams;
  const runId = params.get("run") || "";
  const kind = params.get("kind");
  if (!/^[A-Za-z0-9]{8,32}$/.test(runId) || !Object.hasOwn(ACTORS, kind)) return reply({ error: "Unknown lookup." }, 400);
  const run = (await apify("/actor-runs/" + runId, token)).data;
  const datasetId = run.defaultDatasetId;
  if (RUNNING.has(run.status)) {
    const ds = await apify("/datasets/" + datasetId, token).catch(() => null);
    return reply({ status: "running", count: ds?.data?.itemCount ?? 0 });
  }
  if (run.status !== "SUCCEEDED" && !PARTIAL.has(run.status)) {
    return reply({ error: "The Apify run " + run.status.toLowerCase() + (run.statusMessage ? ": " + run.statusMessage : ".") }, 502);
  }
  const items = await apify("/datasets/" + datasetId + "/items?clean=true&format=json", token);
  const { rows, problems } = toRows(kind, Array.isArray(items) ? items : []);
  if (!rows.length && problems.length) return reply({ error: problemMessage(kind, problems) }, 422);
  return reply({ status: "done", rows, partial: run.status !== "SUCCEEDED", note: run.statusMessage || "" });
}

/** Web-standard handler: (Request, env) -> Response. */
export async function handleScrape(req, env) {
  try {
    if (req.method === "POST") return await start(req, env);
    if (req.method === "GET") return await check(req, env);
    return reply({ error: "Method not allowed." }, 405);
  } catch (err) {
    return reply({ error: err.message || "The scraper is unavailable. Try again shortly." }, err.status || 502);
  }
}
