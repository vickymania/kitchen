// Where the never-suggest list may be: never in public/ (served to anyone),
// only behind the pairing. Who gets it, and that nothing runs without it.
// Uses the made-up list of tests/never-suggest.mjs, so it runs in the public
// copy too; that the real words are nowhere in public/ is checked by the
// private tests/excluded-words.test.mjs.
import { TEST_EXCLUDED, TEST_NAMES } from "./never-suggest.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import worker from "../worker/index.js";
import { makeEnv } from "./d1-shim.mjs";
import { bootstrapSql } from "../tools/admin.mjs";
import {
  excludedCategoryKind, excludedWordsJson, isExcluded, isExcludedLookalike, isExcludedVagueName, setExcludedWords,
} from "../public/shared/excluded.js";
import { canonicalName, householdNamesJson, isGeneric, setHouseholdNames } from "../public/shared/item-names.js";
import { kindFromName } from "../public/shared/product-kinds.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOST = "recipes.localhost:8787";
const GROCERIES = "groceries.localhost:8787";

const call = (env, method, p, { body, cookie, host = HOST } = {}) => worker.fetch(new Request(`http://${host}${p}`, {
  method,
  headers: { Origin: `http://${host}`, ...(cookie ? { Cookie: `kd=${cookie}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}), env);
const tokenOf = (res) => res.headers.getSetCookie().map((c) => c.match(/^kd=([^;]+)/)?.[1]).find(Boolean);

function filesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

/** The files a module imports, all the way down (static and relative dynamic imports). */
function reach(file, seen = new Set()) {
  if (seen.has(file) || !fs.existsSync(file)) return seen;
  seen.add(file);
  for (const m of fs.readFileSync(file, "utf8").matchAll(/^(?:import|export)\s[^;]*?"(\.{1,2}\/[^"]+)"|import\("(\.{1,2}\/[^"]+)"\)/gm)) {
    reach(path.resolve(path.dirname(file), m[1] ?? m[2]), seen);
  }
  return seen;
}

test("never-suggest list: nothing under public/ is the list or reaches outside public/", () => {
  const pub = path.join(ROOT, "public");
  assert.ok(fs.existsSync(path.join(ROOT, "private", "excluded-words.js")));
  for (const f of filesUnder(pub)) {
    assert.notEqual(path.basename(f), "excluded-words.js", f);
    if (!f.endsWith(".js")) continue;
    assert.doesNotMatch(fs.readFileSync(f, "utf8"), /export const (WORDS|PHRASES|ENDINGS)\b/, f);
    for (const dep of reach(f)) assert.ok(dep.startsWith(pub + path.sep), `${f} imports ${dep}, which no browser can load`);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(pub, "sw.js"), "utf8"), /excluded-words/);
});

test("GET /api/me: 401 unpaired, the list for a member on both apps, nothing for a recipes-only person", async () => {
  const env = await makeEnv();
  await env.DB.exec(await bootstrapSql({ household: "Thuis", name: "Thomas", code: "123456" }));
  const none = await call(env, "GET", "/api/me");
  assert.equal(none.status, 401);
  assert.deepEqual(await none.json(), { error: "unpaired" });

  const thomas = tokenOf(await call(env, "POST", "/api/pair", { body: { code: "123456", label: "phone" } }));
  for (const host of [HOST, GROCERIES]) {
    const res = await call(env, "GET", "/api/me", { cookie: thomas, host });
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const { excluded_words: list, household_names: names } = await res.json();
    assert.deepEqual(names, TEST_NAMES);
    assert.deepEqual(list.WORDS, TEST_EXCLUDED.WORDS);
    assert.deepEqual(list.PHRASES, TEST_EXCLUDED.PHRASES);
    assert.deepEqual(list.ENDINGS, TEST_EXCLUDED.ENDINGS);
    assert.deepEqual(list.LOOKALIKE, { source: TEST_EXCLUDED.LOOKALIKE.source, flags: "i" });
  }

  const link = await (await call(env, "POST", "/api/invites", { cookie: thomas, body: { name: "Henk" } })).json();
  const henk = tokenOf(await call(env, "POST", "/api/pair", { body: { invite: link.url.split("/").pop() } }));
  const guest = await call(env, "GET", "/api/me", { cookie: henk });
  assert.equal(guest.status, 200);
  const text = await guest.text();
  assert.ok(!("excluded_words" in JSON.parse(text)));
  assert.ok(!("household_names" in JSON.parse(text)));
  assert.ok(!text.includes("Minoes"));
  assert.ok(!text.includes(TEST_EXCLUDED.WORDS[0]));
});

test("the list filters the same after its trip as JSON to the phone", () => {
  const full = { ...TEST_EXCLUDED, CATEGORY_KINDS: { "groene dingen": "other" }, VAGUE_NAMES: ["groente"] };
  try {
    setExcludedWords(full);
    assert.equal(isExcludedVagueName("groente"), true);
    setExcludedWords(JSON.parse(JSON.stringify(excludedWordsJson())));
    assert.equal(isExcluded("Verse spruitjes"), true);
    assert.equal(isExcluded("Groene Ster kaas"), true);
    assert.equal(isExcluded("Melk"), false);
    assert.equal(isExcludedLookalike("Chips SPRUITSMAAK"), true, "the pattern keeps its flags");
    assert.equal(excludedCategoryKind("groene dingen"), "other");
    assert.equal(excludedCategoryKind("constructor"), undefined);
  } finally {
    setExcludedWords(TEST_EXCLUDED);
  }
});

test("the household's names work the same after their trip as JSON, and without them the generic ones still do", () => {
  const check = () => {
    assert.equal(canonicalName("Tonijn").name, "Minoestuna");
    assert.equal(canonicalName("BROKKEN!").name, "Minoes brokken");
    assert.equal(canonicalName("ei").name, "Eieren");
    assert.equal(isGeneric("Tot straks"), true);
    assert.equal(kindFromName("Lekker minoes eten"), "pet");
  };
  try {
    check();
    setHouseholdNames(JSON.parse(JSON.stringify(householdNamesJson())));
    check();
    setHouseholdNames({ SAME: {} });
    assert.equal(canonicalName("Tonijn").name, "Tonijn");
    assert.equal(canonicalName("ei").name, "Eieren");
    assert.equal(canonicalName("constructor").name, "constructor");
    assert.equal(isGeneric("Tot straks"), false);
    assert.equal(isGeneric("Boodschappen"), true);
    assert.throws(() => setHouseholdNames({}), /SAME is missing/);
  } finally {
    setHouseholdNames(TEST_NAMES);
  }
});

// ------------------------------------------------------------- fail closed

const urlOf = (p) => pathToFileURL(path.join(ROOT, p)).href;
/** Run a snippet in a fresh Node, optionally with private/register.js emptied. */
function fresh(code, { withoutList = false } = {}) {
  const hook = `import { registerHooks } from "node:module";
registerHooks({ load: (url, ctx, next) => (url.endsWith("/private/register.js") ? { format: "module", source: "", shortCircuit: true } : next(url, ctx)) });`;
  const args = withoutList ? ["--import", `data:text/javascript,${encodeURIComponent(hook)}`] : [];
  return spawnSync(process.execPath, [...args, "--input-type=module", "-e", code], { encoding: "utf8", input: "", timeout: 30_000, env: { ...process.env, KITCHEN_TOKEN: "x", KITCHEN_ORIGIN: "http://127.0.0.1:9" } });
}

test("fail closed: asking without a list throws, and a broken list is refused", () => {
  for (const ask of ['isExcluded("Melk")', 'isExcludedLookalike("Melk")', 'excludedCategoryKind("kaas")', "excludedWordsJson()"]) {
    const r = fresh(`import * as x from ${JSON.stringify(urlOf("public/shared/excluded.js"))}; x.${ask};`);
    assert.notEqual(r.status, 0, ask);
    assert.match(r.stderr, /never-suggest list is not registered/, ask);
  }
  assert.throws(() => setExcludedWords({}), /WORDS is missing/);
  assert.throws(() => setExcludedWords(undefined), /WORDS is missing/);
});

test("fail closed: the worker and the MCP server do not start without the list", () => {
  for (const entry of ["worker/index.js", "mcp/server.mjs"]) {
    const code = `await import(${JSON.stringify(urlOf(entry))}); process.exit(0);`;
    const good = fresh(code);
    assert.equal(good.status, 0, `${entry}: ${good.stderr}`);
    const bad = fresh(code, { withoutList: true });
    assert.notEqual(bad.status, 0, entry);
    assert.match(bad.stderr, /never-suggest list is not registered/, entry);
  }
});

test("fail closed: every program that uses the filter or the names registers them, before anything else", () => {
  const data = ["excluded.js", "item-names.js"].map((f) => path.join(ROOT, "public", "shared", f));
  const register = path.join(ROOT, "private", "register.js");
  const programs = ["worker/index.js", "mcp/server.mjs"];
  for (const dir of ["fetcher", "tools"]) {
    for (const n of fs.readdirSync(path.join(ROOT, dir))) {
      if (n.endsWith(".mjs") && /process\.argv/.test(fs.readFileSync(path.join(ROOT, dir, n), "utf8"))) programs.push(`${dir}/${n}`);
    }
  }
  let checked = 0;
  for (const p of programs) {
    const files = reach(path.join(ROOT, p));
    if (!data.some((f) => files.has(f))) continue;
    checked++;
    const firstImport = fs.readFileSync(path.join(ROOT, p), "utf8").match(/^import .*$/m)[0];
    assert.equal(firstImport, 'import "../private/register.js";', p);
  }
  assert.ok(checked > 15, `${checked} programs`);
  assert.ok(fs.existsSync(register));
});

// ------------------------------------------------------------- the phone

test("the phone: the list comes with me, works offline from its own copy, and goes on sign-out", async () => {
  const kv = new Map();
  const later = (req, field = "onsuccess") => { queueMicrotask(() => req[field]?.()); return req; };
  const objectStore = () => ({
    get: (k) => later({ result: structuredClone(kv.get(k)) }),
    put: (v, k) => kv.set(k, structuredClone(v)),
    clear: () => kv.clear(),
  });
  const saved = new Map(["document", "window", "indexedDB"].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  set("document", { body: { dataset: { app: "groceries" } }, visibilityState: "hidden", addEventListener() {} });
  set("window", { addEventListener() {} });
  set("indexedDB", { open: () => later({ result: { transaction: () => later({ objectStore }, "oncomplete") } }) });
  try {
    const store = await import("../public/app/store.js");
    await store.init();
    assert.equal(isExcluded("Spruitjes"), false, "nobody paired: an empty list, no crash");
    assert.equal(store.hasFilter(), false);

    const me = { member: { id: "m1", recipes_only: false } };
    await store.setMe(me);
    assert.equal(store.hasFilter(), false, "signed in without the list: no screen yet (boot.js waits)");
    setHouseholdNames({ SAME: {} });
    await store.setMe({ ...me, excluded_words: { WORDS: ["spruitjes"] } });
    assert.equal(store.hasFilter(), false, "the list without the names: a copy from the version before");
    await store.setMe({ ...me, excluded_words: { WORDS: ["spruitjes"] }, household_names: TEST_NAMES });
    assert.equal(store.hasFilter(), true);
    assert.equal(canonicalName("Tonijn").name, "Minoestuna");
    assert.equal(isExcluded("Spruitjes"), true);

    // The next start, without signal: init alone brings the list back.
    setExcludedWords({ WORDS: [] });
    setHouseholdNames({ SAME: {} });
    await store.init();
    assert.equal(canonicalName("Tonijn").name, "Minoestuna");
    assert.equal(isExcluded("Spruitjes"), true);

    await store.forget();
    assert.equal(kv.size, 0, "nothing of the list stays on the phone");
    assert.equal(store.hasFilter(), false);
    assert.equal(isExcluded("Spruitjes"), false);
    assert.equal(canonicalName("Tonijn").name, "Tonijn");

    await store.setMe({ member: { id: "m2", recipes_only: true } });
    assert.equal(store.hasFilter(), true, "a guest gets no list and needs none");
  } finally {
    for (const [k, d] of saved) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
    setExcludedWords(TEST_EXCLUDED);
    setHouseholdNames(TEST_NAMES);
  }
});
