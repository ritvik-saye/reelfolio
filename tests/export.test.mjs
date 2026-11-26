import test from "node:test";
import assert from "node:assert/strict";
import { makeFile } from "../public/data.mjs";
import { parsePostLink, parseProfileLink } from "../public/links.mjs";
import { handleScrape } from "../lib/scrape.js";

test("post links normalize and unrelated hosts are rejected", () => {
  assert.equal(parsePostLink("https://www.instagram.com/reel/Ab_4cd/?igsh=1").url, "https://www.instagram.com/reel/Ab_4cd/");
  assert.equal(parsePostLink("instagram.com/reels/Ab_4cd").code, "Ab_4cd");
  assert.equal(parsePostLink("https://www.instagram.com/natgeo/reel/Ab_4cd/").type, "reel");
  assert.equal(parsePostLink("https://instagram.com/p/XYZ123/?img_index=1").url, "https://www.instagram.com/p/XYZ123/");
  assert.throws(() => parsePostLink("https://instagram.com.evil.com/reel/Abcdef"));
  assert.throws(() => parsePostLink("https://www.instagram.com/natgeo/"));
});

test("profile links, @handles and bare usernames are accepted", () => {
  assert.equal(parseProfileLink("https://www.instagram.com/studio.north/?hl=en"), "studio.north");
  assert.equal(parseProfileLink("@natgeo"), "natgeo");
  assert.equal(parseProfileLink("natgeo"), "natgeo");
  assert.throws(() => parseProfileLink("https://www.instagram.com/reel/Abcdef/"));
  assert.throws(() => parseProfileLink("instagram.com"));
  assert.throws(() => parseProfileLink("https://example.com/natgeo"));
});

test("all download formats preserve Unicode and formula-safe spreadsheet cells", async () => {
  const row = { username: "editor", text: '=1+"🌻"\nline', id: "42", parent_id: "", timestamp: "", likes: "3", comment_url: "" };
  assert.equal(JSON.parse(await makeFile("comments", [row], "json").text())[0].text, row.text);
  for (const ext of ["csv", "tsv"]) assert.match(await makeFile("comments", [row], ext).text(), /'=1\+""🌻""/u);
  assert.match(await makeFile("comments", [row], "txt").text(), /🌻/);
  const x = await makeFile("followers", [{ username: "a" }], "xlsx").arrayBuffer();
  assert.equal(new DataView(x).getUint32(0, true), 0x04034b50);
});

const post = body => new Request("https://example.test/api/scrape", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const get = q => new Request("https://example.test/api/scrape?" + q);

test("lookups need the operator's Apify key and valid links", async () => {
  assert.equal((await handleScrape(post({ kind: "comments", url: "https://www.instagram.com/reel/ABCDE/" }), {})).status, 503);
  const bad = await handleScrape(post({ kind: "comments", url: "https://example.com/x" }), { APIFY_TOKEN: "k" });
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
  const started = await (await handleScrape(post({ kind: "comments", url: "instagram.com/reel/ABCDE?igsh=x", limit: 50 }), env)).json();
  assert.equal(started.runId, "run12345678");
  assert.match(calls[0], /maxItems=50/);
  const done = await (await handleScrape(get("kind=comments&run=run12345678"), env)).json();
  assert.equal(done.status, "done");
  assert.deepEqual(done.rows.map(r => [r.username, r.parent_id, r.likes]), [["sample", "", "2"], ["other", "42", ""]]);
});

test("follower lookups use the followers actor and surface private-profile errors", async t => {
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    if (String(url).includes("/acts/apify~instagram-followers-following-scraper/runs")) {
      assert.deepEqual(JSON.parse(opts.body), { usernames: ["natgeo"], dataToScrape: "followers", resultsLimit: 100 });
      return Response.json({ data: { id: "runABCDEFGH" } });
    }
    if (String(url).endsWith("/actor-runs/runABCDEFGH")) return Response.json({ data: { status: "RUNNING", defaultDatasetId: "ds2" } });
    if (String(url).endsWith("/datasets/ds2")) return Response.json({ data: { itemCount: 7 } });
    throw Error("unexpected " + url);
  });
  const env = { APIFY_TOKEN: "k" };
  assert.equal((await (await handleScrape(post({ kind: "followers", url: "https://www.instagram.com/natgeo/" }), env)).json()).runId, "runABCDEFGH");
  assert.deepEqual(await (await handleScrape(get("kind=followers&run=runABCDEFGH"), env)).json(), { status: "running", count: 7 });
});

test("an all-error dataset becomes a readable message", async t => {
  t.mock.method(globalThis, "fetch", async url => {
    if (String(url).endsWith("/actor-runs/runPRIVATE1")) return Response.json({ data: { status: "SUCCEEDED", defaultDatasetId: "ds3" } });
    return Response.json([{ error: "private_account", errorDescription: "Profile is private" }]);
  });
  const res = await handleScrape(get("kind=followers&run=runPRIVATE1"), { APIFY_TOKEN: "k" });
  assert.equal(res.status, 422);
  assert.match((await res.json()).error, /Profile is private/);
});
