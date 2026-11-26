import { columns, makeFile } from "./data.mjs";
import { parsePostLink } from "./links.mjs";

const $ = id => document.getElementById(id);
let rows = null, fileBase = "", busy = false, account = { configured: false, connected: false, username: "" };
const POLL_MS = 3000, GIVE_UP_MS = 15 * 60 * 1000;
const sampleRows = ["mira.frames", "studio.north", "jules.edits"].map((username, i) => ({
  username, text: ["That last transition! How did you time it?", "Cut on the second beat, then hold for a frame.", "Saving this for my next edit."][i],
  timestamp: "2026-05-12T10:0" + i + ":00Z", likes: String(12 - i * 4), id: String(101 + i), parent_id: i === 1 ? "101" : "", comment_url: "",
}));

function message(value = "", kind = "") {
  $("message").textContent = value;
  $("message").classList.toggle("error", kind === "error");
  $("message").classList.toggle("working", kind === "working");
}
function preview(data, name = "", sample = false) {
  rows = data; fileBase = name;
  $("count").textContent = (sample ? "Sample · " : "") + (rows?.length || 0).toLocaleString() + " rows";
  $("download").disabled = data === null; $("empty").hidden = Boolean(data?.length); $("table-wrap").hidden = !data?.length;
  $("empty").querySelector("strong").textContent = data === null ? "Your preview will appear here" : "No comments in this export";
  $("empty").querySelector("p").textContent = data === null ? "Load a Reel or try a sample." : "You can still download the empty file.";
  const table = $("table"); table.replaceChildren();
  if (!data?.length) return;
  const header = table.createTHead().insertRow();
  for (const col of columns) { const th = document.createElement("th"); th.scope = "col"; th.textContent = col.replaceAll("_", " "); header.append(th); }
  const body = table.createTBody();
  for (const record of data.slice(0, 20)) { const tr = body.insertRow(); for (const col of columns) tr.insertCell().textContent = record[col] ?? ""; }
}
function reset() { if (!busy) { preview(null); message(); } }

// --- server calls ---
async function call(path, { body, method = body ? "POST" : "GET" } = {}) {
  if (location.protocol === "file:") throw Error("Open the website (npm run dev or the Vercel URL) to load live data.");
  let r;
  try {
    r = await fetch(path, { method, cache: "no-store", headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch { throw Error("Couldn't reach the server. Check your connection and try again."); }
  const data = r.headers.get("content-type")?.includes("application/json") ? await r.json() : null;
  if (!data) throw Error("The server returned an unexpected response (HTTP " + r.status + ").");
  return { ok: r.ok, status: r.status, data };
}
const must = res => { if (!res.ok) throw Error(res.data.error || "The request failed. Please retry."); return res.data; };
const wait = ms => new Promise(res => setTimeout(res, ms));

// --- account box ---
function showAccount() {
  $("account").hidden = !account.configured;
  $("account-out").hidden = account.connected;
  $("account-in").hidden = !account.connected;
  $("account-name").textContent = account.username ? "@" + account.username : "your Instagram account";
  $("replies-note").textContent = account.connected ? "" : "(free on your own Reels when logged in)";
}
async function loadAccount() {
  try { const r = await call("/api/ig/status"); if (r.ok) account = r.data; } catch {}
  showAccount();
}

// --- your own Reel via Instagram login: every comment, free ---
async function exportOwn(media, replies) {
  const all = new Map(), queue = [];
  const add = list => { for (const r of list) all.set(r.id, r); };
  const progress = () => message("Loading comments from Instagram… " + all.size.toLocaleString() + (media.total ? " of about " + media.total.toLocaleString() : "") + " so far.", "working");
  let after = null;
  do {
    const page = must(await call("/api/ig/comments", { body: { mediaId: media.mediaId, permalink: media.permalink, after, replies } }));
    add(page.rows); queue.push(...page.more); after = page.after; progress();
  } while (after);
  for (const item of queue) {
    let cursor = item.after;
    while (cursor) {
      const page = must(await call("/api/ig/replies", { body: { commentId: item.commentId, permalink: media.permalink, after: cursor } }));
      add(page.rows); cursor = page.after; progress();
    }
  }
  return [...all.values()];
}

// --- anyone's public Reel via Apify ---
async function exportPublic(url, limit, replies) {
  const started = must(await call("/api/scrape", { body: { url, limit, replies } }));
  const t0 = Date.now();
  for (;;) {
    await wait(POLL_MS);
    const s = must(await call("/api/scrape?run=" + encodeURIComponent(started.runId)));
    if (s.status === "done") return s;
    const secs = Math.round((Date.now() - t0) / 1000);
    message("Scraping public comments… " + (s.count ? s.count.toLocaleString() + " found so far, " : "") + secs + "s elapsed.", "working");
    if (Date.now() - t0 > GIVE_UP_MS) throw Error("This is taking unusually long. Try a smaller Max results value.");
  }
}

for (const id of ["source", "replies", "limit"]) $(id).addEventListener("input", reset);
$("sample").onclick = () => { if (busy) return; preview(sampleRows, "sample-comments", true); message("Showing fictional sample data. Download it to try a file format."); };
$("guide").onclick = () => $("help").showModal();
document.querySelectorAll(".close").forEach(b => b.onclick = () => b.closest("dialog").close());
$("logout").onclick = async () => {
  try { await call("/api/ig/logout", { body: {} }); } catch {}
  account.connected = false; account.username = ""; showAccount(); message("Logged out of Instagram.");
};

$("source-form").onsubmit = async e => {
  e.preventDefault(); if (busy) return; reset();
  try {
    const raw = $("source").value, { code } = parsePostLink(raw);
    const limit = Math.max(1, Math.min(5000, Number.parseInt($("limit").value, 10) || 100));
    const replies = $("replies").checked;
    $("limit").value = limit;
    busy = true; $("controls").disabled = true; $("sample").disabled = true;
    const notes = [];
    let data = null;

    if (account.connected) {
      message("Looking for this Reel on your Instagram account…", "working");
      const found = await call("/api/ig/find", { body: { url: raw } });
      if (found.ok) {
        data = await exportOwn(found.data, replies);
        notes.push("Exported every comment" + (replies ? " and reply" : "") + " from your Reel.");
      } else if (found.data.loggedOut) {
        account.connected = false; showAccount();
        notes.push("Your Instagram login expired, so this used the public lookup instead.");
      } else if (found.data.notMine) {
        notes.push("This Reel isn't on your account, so it used the public lookup (max " + limit.toLocaleString() + ").");
      } else throw Error(found.data.error || "Instagram couldn't return this Reel.");
    }

    if (data === null) {
      message("Starting the public lookup…", "working");
      const result = await exportPublic(raw, limit, replies);
      data = result.rows;
      if (result.partial) notes.push("The scrape stopped early, so this list may be incomplete.");
    }

    preview(data, code + "-comments");
    if (data.length > 20) notes.push("Showing the first 20 rows. Your download includes all " + data.length.toLocaleString() + ".");
    else if (!data.length) notes.push("No comments came back. The Reel may be private or have none.");
    message(notes.join(" ") || "Your export is ready.");
  } catch (err) { message(err.message || "Unable to load comments. Please retry.", "error"); }
  finally { busy = false; $("controls").disabled = false; $("sample").disabled = false; }
};

$("download").onclick = () => {
  if (rows === null) return;
  try {
    const format = $("format").value, blob = makeFile(rows, format);
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = "reelfolio-" + fileBase + "." + format; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (err) { message(err.message, "error"); }
};

// After returning from Instagram's login screen.
const login = new URLSearchParams(location.search).get("login");
if (login) {
  history.replaceState(null, "", location.pathname);
  message(login === "ok" ? "Logged in with Instagram. Paste one of your Reels to export every comment." :
    login === "cancelled" ? "Instagram login was cancelled." :
    "Instagram login didn't work. Make sure it's a Business or Creator account and try again.", login === "ok" ? "" : "error");
}
loadAccount();
