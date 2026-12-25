// One op that breaks must not block the queue behind it (worker/ops-store.js
// applyOps), and a loader never runs an op on a cut list of rows.
import "./never-suggest.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../worker/index.js";
import { bootstrapSql } from "../tools/admin.mjs";
import { makeEnv } from "./d1-shim.mjs";

const ORIGIN = "http://groceries.localhost:8787";

async function household() {
  const env = await makeEnv();
  await env.DB.exec(await bootstrapSql({ household: "Home", name: "Thomas", code: "123456" }));
  const res = await call(env, "/api/pair", { code: "123456", label: "test phone" });
  assert.equal(res.status, 200);
  const cookie = res.headers.getSetCookie().map((c) => c.match(/^kd=([^;]+)/)?.[1]).find(Boolean);
  return { env, cookie };
}

function call(env, path, body, cookie) {
  const headers = { "Content-Type": "application/json", Origin: ORIGIN };
  if (cookie) headers.Cookie = `kd=${cookie}`;
  return worker.fetch(new Request(ORIGIN + path, { method: "POST", headers, body: JSON.stringify(body) }), env);
}

const add = (n, title) => ({ op_id: `op-error-${n}`, type: "entry.add", id: `entry-err-${n}`, item_id: `item-err-${n}`, title, amounts: [{ qty: 1, unit: null }] });
const titles = (env) => env.DB.db.prepare("SELECT title FROM list_entries WHERE deleted_at IS NULL ORDER BY title").all().map((r) => r.title);
const applied = (env, opId) => env.DB.db.prepare("SELECT COUNT(*) AS n FROM applied_ops WHERE op_id = ?").get(opId).n;
const rev = (env) => env.DB.db.prepare("SELECT rev FROM households").get().rev;

/** A line the engine cannot merge into: amounts that are no list make it throw a TypeError. */
async function poisoned() {
  const home = await household();
  const res = await call(home.env, "/api/ops", { ops: [add(1, "Melk")] }, home.cookie);
  assert.equal(res.status, 200);
  home.env.DB.db.exec("UPDATE list_entries SET amounts = '5'");
  return home;
}

async function quietly(fn) {
  const { error } = console;
  const lines = [];
  console.error = (...a) => lines.push(a.join(" "));
  try {
    return { value: await fn(), lines };
  } finally {
    console.error = error;
  }
}

test("an op that throws fails alone: the others apply, and a retry does not get stuck", async () => {
  const { env, cookie } = await poisoned();
  const ops = [add(2, "Brood"), { ...add(3, "Melk"), note: "secret-note" }, add(4, "Kaas")];
  const before = rev(env);
  const { value: res, lines } = await quietly(() => call(env, "/api/ops", { ops }, cookie));
  assert.equal(res.status, 200);
  const { results } = await res.json();
  assert.deepEqual(results.map((r) => r.ok), [true, false, true]);
  assert.deepEqual(results[1], { op_id: "op-error-3", ok: false, error: "internal" });
  assert.deepEqual(titles(env), ["Brood", "Kaas", "Melk"]);
  assert.equal(applied(env, "op-error-3"), 0);
  assert.equal(rev(env), before + 2);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /entry\.add/);
  assert.doesNotMatch(lines[0], /secret-note|Melk/);

  const { value: again } = await quietly(() => call(env, "/api/ops", { ops }, cookie));
  assert.equal(again.status, 200);
  assert.deepEqual((await again.json()).results.map((r) => r.ok), [true, false, true]);
  assert.equal(rev(env), before + 2);
});

test("quick-add answers a broken op with a 5xx, so the widget keeps the line", async () => {
  const { env, cookie } = await poisoned();
  const { value: res } = await quietly(() => call(env, "/api/quick-add", { text: "melk", op_id: "op-error-quick" }, cookie));
  assert.equal(res.status, 500);
});

test("a read or a write D1 refuses fails the request, so the client retries", async () => {
  for (const broken of [/FROM list_entries/, /INSERT INTO applied_ops/]) {
    const { env, cookie } = await household();
    const { prepare, batch } = env.DB;
    const fail = () => { throw new Error("D1_ERROR: Network connection lost."); };
    if (broken.source.startsWith("FROM")) {
      env.DB.prepare = (sql) => {
        const stmt = prepare.call(env.DB, sql);
        return broken.test(sql) ? { bind: () => ({ all: async () => fail() }) } : stmt;
      };
    } else {
      env.DB.batch = async () => fail();
    }
    const failed = await quietly(async () => (await call(env, "/api/ops", { ops: [add(5, "Ui")] }, cookie).catch(() => null))?.status ?? 500);
    assert.equal(failed.value, 500);
    Object.assign(env.DB, { prepare, batch });
    const res = await call(env, "/api/ops", { ops: [add(5, "Ui")] }, cookie);
    assert.deepEqual((await res.json()).results.map((r) => r.ok), [true]);
  }
});

test("more than 100 rows by id are all loaded", async () => {
  const { env, cookie } = await household();
  const hh = env.DB.db.prepare("SELECT id FROM households").get().id;
  const at = "2026-12-01T10:00:00.000Z";
  env.DB.db.prepare("INSERT INTO items (household_id, id, name, name_key, created_at, rev) VALUES (?, 'item-many', 'Soep', 'soep', ?, 1)").run(hh, at);
  const product = env.DB.db.prepare("INSERT INTO products (household_id, id, item_id, name, product_key, shelf_days, shelf_source, created_at, updated_at, rev) VALUES (?, ?, 'item-many', ?, ?, 500, 'person', ?, ?, 1)");
  const row = env.DB.db.prepare("INSERT INTO pantry (household_id, id, item_id, product_id, title, amount, added_on, use_by, use_by_source, created_at, updated_at, rev) VALUES (?, ?, 'item-many', ?, 'Soep', 1, '2026-12-01', '2028-04-14', 'estimate', ?, ?, 1)");
  for (let i = 0; i < 130; i++) {
    product.run(hh, `product-many-${i}`, `Soep ${i}`, `soep ${i}||`, at, at);
    row.run(hh, `pantry-many-${i}`, `product-many-${i}`, at, at);
  }
  const res = await call(env, "/api/ops", { ops: [{ op_id: "op-error-shelf", type: "item.shelf", item_id: "item-many", shelf_days: 3, source: "person" }] }, cookie);
  assert.deepEqual((await res.json()).results.map((r) => r.ok), [true]);
  // Every product has its own shelf life, so no row may take the item's 3 days.
  assert.equal(env.DB.db.prepare("SELECT COUNT(*) AS n FROM pantry WHERE use_by <> '2028-04-14'").get().n, 0);
});
