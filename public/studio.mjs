import { columns, makeFile } from "./data.mjs";
import { parsePostLink, parseProfileLink } from "./links.mjs";

const $ = id => document.getElementById(id);
let mode = "comments", rows = null, fileBase = "", busy = false, job = 0;
const POLL_MS = 3000, GIVE_UP_MS = 15 * 60 * 1000;
const accounts = ["mira.frames", "studio.north", "jules.edits"];
const sampleRows = {
  comments: accounts.map((username, i) => ({ username, text: ["That last transition! How did you time it?", "Cut on the second beat, then hold for a frame.", "Saving this for my next edit."][i], timestamp: "2026-05-12T10:0" + i + ":00Z", likes: String(12 - i * 4), id: String(101 + i), parent_id: i === 1 ? "101" : "", comment_url: "" })),
  followers: accounts.map((username, i) => ({ username, full_name: ["Mira Frames", "Studio North", "Jules Edits"][i], profile_url: "https://www.instagram.com/" + username + "/", is_verified: "no", is_private: i === 2 ? "yes" : "no", user_id: String(9000 + i) })),
};

function message(value = "", kind = "") {
  $("message").textContent = value;
  $("message").classList.toggle("error", kind === "error");
  $("message").classList.toggle("working", kind === "working");
}
function preview(data, name = "", sample = false) {
  rows = data; fileBase = name;
  $("count").textContent = (sample ? "Sample · " : "") + (rows?.length || 0).toLocaleString() + " rows";
  $("download").disabled = data === null; $("empty").hidden = Boolean(data?.length); $("table-wrap").hidden = !data?.length;
  $("empty").querySelector("strong").textContent = data === null ? "Your preview will appear here" : "No rows in this export";
  $("empty").querySelector("p").textContent = data === null ? "Load your data or try a sample." : "You can still download the empty dataset.";
  const table = $("table"); table.replaceChildren();
  if (!data?.length) return;
  const header = table.createTHead().insertRow();
  for (const col of columns[mode]) { const th = document.createElement("th"); th.scope = "col"; th.textContent = col.replaceAll("_", " "); header.append(th); }
  const body = table.createTBody();
  for (const record of data.slice(0, 20)) { const tr = body.insertRow(); for (const col of columns[mode]) tr.insertCell().textContent = record[col] ?? ""; }
}
function reset() { if (!busy) { preview(null); message(); } }
function choose(next) {
  if (busy) return;
  mode = next; reset(); $("source").value = "";
  const followers = mode === "followers";
  $("ig-options").hidden = followers;
  $("reels").setAttribute("aria-pressed", String(!followers)); $("followers").setAttribute("aria-pressed", String(followers));
  $("source-label").textContent = followers ? "Instagram profile link" : "Instagram Reel link";
  $("source").placeholder = followers ? "https://www.instagram.com/username/" : "https://www.instagram.com/reel/…";
  $("source-hint").textContent = followers ? "Paste a public profile link or just the username." : "Paste a public Reel or post link.";
  $("load").textContent = followers ? "Load followers" : "Load comments";
}

async function api(opts = {}, query = "") {
  if (location.protocol === "file:") throw Error("Run the website (npm run dev or the Vercel URL) to load live data.");
  let r;
  try { r = await fetch("/api/scrape" + query, { cache: "no-store", ...opts }); }
  catch { throw Error("Couldn't reach the server. Check your connection and try again."); }
  const data = r.headers.get("content-type")?.includes("application/json") ? await r.json() : null;
  if (!data) throw Error("The server returned an unexpected response (HTTP " + r.status + ").");
  if (!r.ok) throw Error(data.error || "The request failed. Please retry.");
  return data;
}
const wait = ms => new Promise(res => setTimeout(res, ms));

async function scrape(kind, url, limit, replies) {
  const mine = ++job;
  const started = await api({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, url, limit, replies }) });
  const t0 = Date.now();
  const noun = kind === "comments" ? "comments" : "followers";
  while (mine === job) {
    await wait(POLL_MS);
    const s = await api({}, "?kind=" + kind + "&run=" + encodeURIComponent(started.runId));
    if (s.status === "done") return s;
    const secs = Math.round((Date.now() - t0) / 1000);
    message("Scraping " + noun + " via Apify… " + (s.count ? s.count.toLocaleString() + " found so far, " : "") + secs + "s elapsed.", "working");
    if (Date.now() - t0 > GIVE_UP_MS) throw Error("This is taking unusually long. Try a smaller Max results value.");
  }
  throw Error("Cancelled.");
}

$("reels").onclick = () => choose("comments"); $("followers").onclick = () => choose("followers");
for (const id of ["source", "replies", "limit"]) $(id).addEventListener("input", reset);
$("sample").onclick = () => { if (busy) return; preview(sampleRows[mode], "sample-" + mode, true); message("Showing fictional sample data. Download it to try a file format."); };
$("guide").onclick = () => $("help").showModal();
document.querySelectorAll(".close").forEach(b => b.onclick = () => b.closest("dialog").close());

$("source-form").onsubmit = async e => {
  e.preventDefault(); if (busy) return; reset();
  try {
    const raw = $("source").value;
    const id = mode === "comments" ? parsePostLink(raw).code : parseProfileLink(raw);
    const limit = Math.max(1, Math.min(5000, Number.parseInt($("limit").value, 10) || 100));
    $("limit").value = limit;
    busy = true; $("controls").disabled = true; $("sample").disabled = true;
    message("Starting the lookup…", "working");
    const result = await scrape(mode, raw, limit, mode === "comments" && $("replies").checked);
    const data = result.rows;
    preview(data, id + "-" + mode);
    const notes = [];
    if (data.length > 20) notes.push("Showing the first 20 rows. Your download includes all " + data.length.toLocaleString() + " rows.");
    else notes.push(data.length ? "Your export is ready." : "No rows came back. The account or post may be private, or have none.");
    if (result.partial) notes.push("The scrape stopped early, so this list may be incomplete.");
    if (mode === "followers" && data.length && data.length < limit) notes.push("Got fewer than requested. On Apify's free plan only the first page of followers is returned.");
    message(notes.join(" "));
  } catch (err) { message(err.message || "Unable to load data. Please retry.", "error"); }
  finally { busy = false; $("controls").disabled = false; $("sample").disabled = false; }
};

$("download").onclick = () => {
  if (rows === null) return;
  try {
    const format = $("format").value, blob = makeFile(mode, rows, format);
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = "reelfolio-" + fileBase + "." + format; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (err) { message(err.message, "error"); }
};
