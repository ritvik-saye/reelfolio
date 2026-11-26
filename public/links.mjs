// Shared by the browser UI and the server so both accept exactly the same links.
const HOSTS = new Set(["instagram.com", "www.instagram.com", "m.instagram.com"]);
const SHORTCODE = /^[A-Za-z0-9_-]{5,64}$/;
const POST_TYPES = new Set(["reel", "reels", "p", "tv"]);

function parseUrl(input) {
  const raw = String(input ?? "").trim();
  let url;
  try { url = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw); } catch {}
  if (!url || !["http:", "https:"].includes(url.protocol) || !HOSTS.has(url.hostname.toLowerCase()) || url.port || url.username || url.password) return null;
  return url.pathname.split("/").filter(Boolean);
}

/** Returns {code, type, url} for a Reel/post link, or throws a readable error. */
export function parsePostLink(input) {
  const parts = parseUrl(input);
  if (!parts) throw Error("Enter a valid instagram.com Reel or post link.");
  // Accept /reel/CODE, /reels/CODE, /p/CODE, /tv/CODE and /username/reel/CODE.
  const at = parts.findIndex(p => POST_TYPES.has(p.toLowerCase()));
  const code = at >= 0 ? parts[at + 1] : undefined;
  if (at < 0 || at > 1 || !code || !SHORTCODE.test(code)) throw Error("Paste the Reel's direct link, like https://www.instagram.com/reel/ABC123/.");
  const type = parts[at].toLowerCase() === "p" ? "p" : parts[at].toLowerCase() === "tv" ? "tv" : "reel";
  return { code, type, url: "https://www.instagram.com/" + type + "/" + code + "/" };
}
