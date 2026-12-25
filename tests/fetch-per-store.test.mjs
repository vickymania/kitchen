// The deals run store by store (fetcher/fetch.mjs): one that fails or comes
// back empty keeps its offers, the others are pushed. Fake sources, the real
// worker, no network.
import "./never-suggest.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import worker from "../worker/index.js";
import { makeEnv } from "./d1-shim.mjs";
import { bootstrapSql } from "../tools/admin.mjs";
import { amsterdamDay } from "../worker/offers.js";
import { run, collapsed } from "../fetcher/fetch.mjs";
import { logErrors } from "../fetcher/review.mjs";

const ORIGIN = "http://groceries.localhost:8787";
const day = (offset) => amsterdamDay(new Date(Date.now() + offset * 86400_000));
const TODAY = day(0);

function call(env, method, p, { body, cookie } = {}) {
  const headers = { Origin: ORIGIN };
  if (cookie) headers.Cookie = `kd=${cookie}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return worker.fetch(new Request(`${ORIGIN}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
}
const tokenOf = (res) => res.headers.getSetCookie().map((c) => c.match(/^kd=([^;]+)/)?.[1]).find(Boolean);
const folder = (store, name, price = 1.99) => ({ name, shop: { name: store }, priceAfterDiscount: price, activeFrom: TODAY, expireAfter: day(5) });

/** A household with three items, the paired home server and two fake shops next to AH. */
async function setup() {
  const env = await makeEnv();
  await env.DB.exec(await bootstrapSql({ household: "Thuis", name: "Thomas", code: "123456" }));
  const thomas = tokenOf(await call(env, "POST", "/api/pair", { body: { code: "123456", label: "phone" } }));
  const ops = ["Kipfilet", "Melk", "Uien"].map((title, i) => ({ op_id: `op-store-00000${i}`, type: "entry.add", id: `entry-store-${i}000`, item_id: `item-store-${i}000`, title }));
  await call(env, "POST", "/api/ops", { cookie: thomas, body: { ops } });
  const { code } = await (await call(env, "POST", "/api/codes", { cookie: thomas, body: { for: "fetcher" } })).json();
  const token = tokenOf(await call(env, "POST", "/api/pair", { body: { code, label: "Thuisserver" } }));
  const stateFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "kitchen-offers-")), "offers-state.json");
  // A state from an earlier night, so a handful of offers is believed.
  fs.writeFileSync(stateFile, JSON.stringify({ dirk: { count: 1, day: TODAY, names: ["Dirk"] } }));
  const post = (url, init) => worker.fetch(new Request(url, { ...init, headers: { ...init.headers, Origin: ORIGIN } }), env);
  const lines = [];
  const sources = {
    ah: [{ title: "AH Rode uien", mechanism: "bonus" }],
    dirk: () => [folder("Dirk", "Kipfilet")],
    lidl: () => [folder("Lidl", "Halfvolle melk")],
  };
  const night = () => run("push", {
    today: TODAY, stateFile, origin: ORIGIN, token, post, shops: ["dirk", "lidl"],
    say: (...a) => lines.push(`${new Date().toISOString()} ${a.join(" ")}`),
    ah: async () => ({ period: { bonusStartDate: TODAY, bonusEndDate: day(5) }, items: sources.ah }),
    folder: async (slug) => ({ brochures: 1, offers: sources[slug]() }),
  });
  const live = async () => (await (await call(env, "GET", "/api/sync?since=0", { cookie: thomas })).json())
    .offers.filter((o) => !o.deleted_at).map((o) => `${o.store}: ${o.name} ${o.price_cents ?? ""}`.trim()).sort();
  return { night, live, sources, lines, stateFile };
}

test("fetch: a store that throws keeps its offers, the others are pushed and the failure is reported", async () => {
  const { night, live, sources, lines } = await setup();
  assert.deepEqual((await night()).failed, []);
  sources.dirk = () => {
    throw new Error("dirk folders: HTTP 500");
  };
  sources.lidl = () => [folder("Lidl", "Halfvolle melk", 0.89)];
  sources.ah = [{ title: "AH Kipfilet", mechanism: "bonus" }];
  const out = await night();
  assert.deepEqual(out.failed, [{ id: "dirk", error: "dirk folders: HTTP 500" }]);
  assert.deepEqual(await live(), ["Albert Heijn: AH Kipfilet", "Dirk: Kipfilet 199", "Lidl: Halfvolle melk 89"]);
  assert.deepEqual(logErrors(lines.join("\n")), ["FAILED dirk: dirk folders: HTTP 500 (its offers are kept)"]);
});

test("fetch: a store that had offers and now has none is not pushed, and it is logged", async () => {
  const { night, live, sources, lines, stateFile } = await setup();
  await night();
  sources.lidl = () => [];
  sources.ah = [];
  const out = await night();
  assert.deepEqual(out.held.map((h) => h.id), ["ah", "lidl"]);
  assert.deepEqual(await live(), ["Albert Heijn: AH Rode uien", "Dirk: Kipfilet 199", "Lidl: Halfvolle melk 199"]);
  assert.equal(logErrors(lines.join("\n")).length, 2);
  assert.match(lines.join("\n"), /suspicious, kept: lidl returned 0 offers \(last good: 1 on /);
  assert.equal(JSON.parse(fs.readFileSync(stateFile, "utf8")).lidl.count, 1, "a held store keeps its last good count");
});

test("fetch: under a third of the last count is held for a week, then believed; empty never is", () => {
  const last = { count: 90, day: "2026-10-01" };
  assert.equal(collapsed(29, last, "2026-10-08"), true);
  assert.equal(collapsed(30, last, "2026-10-02"), false);
  assert.equal(collapsed(29, last, "2026-10-09"), false);
  assert.equal(collapsed(0, last, "2026-11-30"), true);
  assert.equal(collapsed(3, undefined, "2026-10-02"), false);
});
