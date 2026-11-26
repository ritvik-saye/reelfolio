import test from "node:test";
import assert from "node:assert/strict";
import { makeFile } from "../public/data.mjs";
import { parsePostLink } from "../public/links.mjs";
import { handleScrape } from "../lib/scrape.js";
import { handleInstagram } from "../lib/instagram.js";

test("post links normalize and unrelated hosts are rejected", () => {
  assert.equal(parsePostLink("https://www.instagram.com/reel/Ab_4cd/?igsh=1").url, "https://www.instagram.com/reel/Ab_4cd/");
  assert.equal(parsePostLink("instagram.com/reels/Ab_4cd").code, "Ab_4cd");
  assert.equal(parsePostLink("https://www.instagram.com/natgeo/reel/Ab_4cd/").type, "reel");
  assert.equal(parsePostLink("https://instagram.com/p/XYZ123/?img_index=1").url, "https://www.instagram.com/p/XYZ123/");
  assert.throws(() => parsePostLink("https://instagram.com.evil.com/reel/Abcdef"));
  assert.throws(() => parsePostLink("https://www.instagram.com/natgeo/"));
});

test("all download formats preserve Unicode and formula-safe spreadsheet cells", async () => {
  const row = { username: "editor", text: '=1+"🌻"\nline', id: "42", parent_id: "", timestamp: "", likes: "3", comment_url: "" };
  assert.equal(JSON.parse(await makeFile([row], "json").text())[0].text, row.text);
  for (const ext of ["csv", "tsv"]) assert.match(await makeFile([row], ext).text(), /'=1\+""🌻""/u);
  assert.match(await makeFile([row], "txt").text(), /🌻/);
  const x = await makeFile([{ username: "a" }], "xlsx").arrayBuffer();
  assert.equal(new DataView(x).getUint32(0, true), 0x04034b50);
});

const post = body => new Request("https://example.test/api/scrape", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const get = q => new Request("https://example.test/api/scrape?" + q);

test("lookups need the operator's Apify key and valid links", async () => {
  assert.equal((await handleScrape(post({ url: "https://www.instagram.com/reel/ABCDE/" }), {})).status, 503);
  const bad = await handleScrape(post({ url: "https://example.com/x" }), { APIFY_TOKEN: "k" });
  assert.equal(bad.status, 400);
});

test("comment lookups start the comment actor and map replies to their parent", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push(String(url));
    assert.equal(opts.headers.Authorization, "Bearer test-key");
    if (String(url).includes("/acts/apify~instagram-comment-scraper/runs")) {
      const input = JSON.parse(opts.body);
      assert.deepEqual(input.directUrls, ["https://www.instagram.com/reel/ABCDE/"]);
      assert.equal(input.resultsLimit, 50);
      return Response.json({ data: { id: "run12345678" } });
    }
    if (String(url).endsWith("/actor-runs/run12345678")) return Response.json({ data: { status: "SUCCEEDED", defaultDatasetId: "ds1" } });
    if (String(url).includes("/datasets/ds1/items")) return Response.json([
      { id: "42", ownerUsername: "sample", text: "Hello", likesCount: 2, timestamp: "t" },
      { id: "43", ownerUsername: "other", text: "Hi", parentCommentUrl: "https://www.instagram.com/reel/ABCDE/c/42/" },
    ]);
    throw Error("unexpected " + url);
  });
  const env = { APIFY_TOKEN: "test-key" };
  const started = await (await handleScrape(post({ url: "instagram.com/reel/ABCDE?igsh=x", limit: 50 }), env)).json();
  assert.equal(started.runId, "run12345678");
  assert.match(calls[0], /maxItems=50/);
  const done = await (await handleScrape(get("run=run12345678"), env)).json();
  assert.equal(done.status, "done");
  assert.deepEqual(done.rows.map(r => [r.username, r.parent_id, r.likes]), [["sample", "", "2"], ["other", "42", ""]]);
});

test("an all-error dataset becomes a readable message", async t => {
  t.mock.method(globalThis, "fetch", async url => {
    if (String(url).endsWith("/actor-runs/runPRIVATE1")) return Response.json({ data: { status: "SUCCEEDED", defaultDatasetId: "ds3" } });
    return Response.json([{ error: "private", errorDescription: "Post is private" }]);
  });
  const res = await handleScrape(get("run=runPRIVATE1"), { APIFY_TOKEN: "k" });
  assert.equal(res.status, 422);
  assert.match((await res.json()).error, /Post is private/);
});

const IG = { IG_APP_ID: "123", IG_APP_SECRET: "shh" };
const ig = (path, init) => handleInstagram(new Request("https://site.test/api/ig/" + path, init), IG);
const igPost = (path, body, cookie) => ig(path, { method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });

test("instagram login is off until configured, and data calls need a login", async () => {
  const off = await handleInstagram(new Request("https://site.test/api/ig/status"), {});
  assert.deepEqual(await off.json(), { configured: false, connected: false, username: "" });
  assert.deepEqual(await (await ig("status")).json(), { configured: true, connected: false, username: "" });
  assert.equal((await igPost("find", { url: "https://www.instagram.com/reel/ABCDE/" })).status, 401);
});

test("login redirects to Instagram and the callback stores an encrypted session", async t => {
  const start = await ig("login");
  assert.equal(start.status, 302);
  const auth = new URL(start.headers.get("location"));
  assert.equal(auth.origin + auth.pathname, "https://www.instagram.com/oauth/authorize");
  assert.equal(auth.searchParams.get("redirect_uri"), "https://site.test/api/ig/callback");
  assert.match(auth.searchParams.get("scope"), /instagram_business_manage_comments/);
  const state = auth.searchParams.get("state");
  assert.equal((await ig("callback?code=abc&state=wrong", { headers: { cookie: "rf_state=" + state } })).headers.get("location"), "/?login=failed");

  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const u = String(url);
    if (u === "https://api.instagram.com/oauth/access_token") {
      assert.equal(opts.body.get("code"), "abc");
      return Response.json({ data: [{ access_token: "short", user_id: "1" }] });
    }
    if (u.startsWith("https://graph.instagram.com/access_token")) return Response.json({ access_token: "long", expires_in: 5184000 });
    if (u.startsWith("https://graph.instagram.com/v27.0/me?")) return Response.json({ username: "me.creator" });
    throw Error("unexpected " + u);
  });
  const done = await ig("callback?code=abc%23_&state=" + state, { headers: { cookie: "rf_state=" + state } });
  assert.equal(done.headers.get("location"), "/?login=ok");
  const session = done.headers.getSetCookie().find(c => c.startsWith("rf_session="));
  assert.match(session, /HttpOnly/); assert.doesNotMatch(session, /long/);
  const status = await ig("status", { headers: { cookie: session.split(";")[0] } });
  assert.deepEqual(await status.json(), { configured: true, connected: true, username: "me.creator" });
});

test("logged-in exports find the Reel, page through comments and collect replies", async t => {
  t.mock.method(globalThis, "fetch", async url => {
    const u = new URL(String(url));
    if (u.hostname === "api.instagram.com") return Response.json({ access_token: "tok" });
    if (u.pathname === "/access_token") return Response.json({});
    if (u.pathname === "/v27.0/me") return Response.json({ username: "me" });
    assert.equal(u.searchParams.get("access_token"), "tok");
    if (u.pathname === "/v27.0/me/media") return u.searchParams.get("after")
      ? Response.json({ data: [{ id: "777", shortcode: "ABCDE", permalink: "https://www.instagram.com/reel/ABCDE/", comments_count: 3 }] })
      : Response.json({ data: [{ id: "1", shortcode: "OTHER" }], paging: { next: "x", cursors: { after: "p2" } } });
    if (u.pathname === "/v27.0/777/comments") {
      assert.match(u.searchParams.get("fields"), /replies/);
      return Response.json({ data: [{ id: "10", text: "hi", username: "a", like_count: 1, replies: { data: [{ id: "11", text: "yo", username: "b" }], paging: { next: "y", cursors: { after: "r2" } } } }] });
    }
    if (u.pathname === "/v27.0/10/replies") return Response.json({ data: [{ id: "12", text: "late", username: "c" }] });
    throw Error("unexpected " + u);
  });
  const start = new URL((await ig("login")).headers.get("location")).searchParams.get("state");
  const cb = await ig("callback?code=c&state=" + start, { headers: { cookie: "rf_state=" + start } });
  const cookie = cb.headers.getSetCookie().find(c => c.startsWith("rf_session=")).split(";")[0];

  const found = await (await igPost("find", { url: "https://www.instagram.com/reel/ABCDE/?igsh=1" }, cookie)).json();
  assert.deepEqual(found, { mediaId: "777", permalink: "https://www.instagram.com/reel/ABCDE/", total: 3 });
  const page = await (await igPost("comments", { mediaId: "777", permalink: found.permalink, replies: true }, cookie)).json();
  assert.deepEqual(page.rows.map(r => [r.id, r.parent_id]), [["10", ""], ["11", "10"]]);
  assert.equal(page.rows[0].comment_url, "https://www.instagram.com/reel/ABCDE/c/10/");
  assert.deepEqual(page.more, [{ commentId: "10", after: "r2" }]);
  assert.equal(page.after, null);
  const more = await (await igPost("replies", { commentId: "10", after: "r2" }, cookie)).json();
  assert.deepEqual(more.rows.map(r => [r.id, r.parent_id, r.username]), [["12", "10", "c"]]);

  t.mock.method(globalThis, "fetch", async () => Response.json({ data: [{ id: "1", shortcode: "NOPE1" }] }));
  const notMine = await igPost("find", { url: "https://www.instagram.com/reel/ABCDE/" }, cookie);
  assert.equal(notMine.status, 404); assert.equal((await notMine.json()).notMine, true);
});
