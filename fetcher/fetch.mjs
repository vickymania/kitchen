// The daily deals run on the home server (AH answers there; from
// Cloudflare it answers 403). Installed in ~/kitchen-fetcher by
// fetcher/deploy.mjs, started by run.sh from crontab.
//
//   node fetcher/fetch.mjs dry-run   fetch everything, print counts per store, send nothing
//   node fetcher/fetch.mjs push      fetch everything, send what arrived to /api/offers/sync
//   node fetcher/fetch.mjs pair      link this server as the device "Thuisserver" with a
//                                    fetcher code (node tools/admin.mjs code --fetcher),
//                                    typed on stdin; the token goes to ./token (mode 600)
//
// config.env next to run.sh: KITCHEN_ORIGIN, MODE (read by run.sh), and
// optionally FOLDER_SHOPS (comma-separated allefolders slugs).
// Every store stands on its own: one that fails, or comes back empty or far
// smaller than last time, is named in `keep`, so the worker leaves its offers
// until their own end date; the others are pushed as usual. The counts of the
// last good push per store are in ./offers-state.json. A failed store makes
// the exit code 1.
// The token is never printed, logged or sent anywhere but KITCHEN_ORIGIN.
import "../private/register.js";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { ahBonus, shopOffers, DEFAULT_SHOPS } from "./sources.mjs";
import { AH_STORE, fromAhBonus, fromFolder, prepare, countByStore, dutchDay } from "./normalise.mjs";

const HOME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN_FILE = path.join(HOME, "token");
try {
  process.loadEnvFile(path.join(HOME, "config.env"));
} catch {
  // No config.env: the defaults below.
}
const ORIGIN = (process.env.KITCHEN_ORIGIN || "https://groceries.vexed.works").replace(/\/+$/, "");
const SHOPS = process.env.FOLDER_SHOPS?.trim() ? process.env.FOLDER_SHOPS.split(",").map((s) => s.trim()).filter(Boolean) : DEFAULT_SHOPS;

const STATE_FILE = path.join(HOME, "offers-state.json");
/** Without any history yet, fewer offers than this means something went wrong. */
const MIN_OFFERS = 50;
/** A store with fewer than this part of its last good count is not believed... */
const COLLAPSE = 1 / 3;
/** ...for this many days; after that the smaller count is the store's new size. An empty answer is never believed. */
const HOLD_DAYS = 7;

const log = (...a) => console.log(new Date().toISOString(), ...a);

/** Is this count too small to replace the store's offers? `last`: { count, day } of its last good push, or undefined. */
export function collapsed(count, last, today) {
  if (count === 0) return true;
  if (!last || count >= last.count * COLLAPSE) return false;
  return (Date.parse(today) - Date.parse(last.day)) / 86400_000 <= HOLD_DAYS;
}

/**
 * Every source on its own: fetched, parsed and judged; a source that throws
 * never stops the others. Returns the offers of the good sources, what each
 * source said, and `keep`: the store names of the failed and held ones.
 * `ah` and `folder` are for the tests.
 */
export async function collect(today, { shops = SHOPS, ah = ahBonus, folder = shopOffers, state = {} } = {}) {
  const list = [
    {
      id: "ah",
      names: [AH_STORE],
      async load() {
        const { period, items } = await ah(today);
        return { raw: items.map((i) => fromAhBonus(i, period)), info: { period: `${period.bonusStartDate}..${period.bonusEndDate}`, items: items.length } };
      },
    },
    ...shops.map((slug) => ({
      id: slug,
      names: [slug],
      async load() {
        const { brochures, offers } = await folder(slug);
        return { raw: offers.map(fromFolder), info: { brochures, offers: offers.length } };
      },
    })),
  ];
  const out = { offers: [], sources: {}, dropped: {}, good: [], failed: [], held: [], keep: [] };
  for (const { id, names, load } of list) {
    const last = state[id];
    const known = [...new Set([...names, ...(last?.names ?? [])])];
    try {
      const { raw, info } = await load();
      const { offers, dropped } = prepare(raw, today);
      out.sources[id] = info;
      for (const [why, n] of Object.entries(dropped)) out.dropped[why] = (out.dropped[why] ?? 0) + n;
      if (collapsed(offers.length, last, today)) {
        out.held.push({ id, count: offers.length, last });
        out.keep.push(...known);
        continue;
      }
      out.offers.push(...offers);
      out.good.push({ id, count: offers.length, names: [...new Set(offers.map((o) => o.store))] });
    } catch (e) {
      out.failed.push({ id, error: e.message });
      out.keep.push(...known);
    }
  }
  return out;
}

function readState(file) {
  try {
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    return state && typeof state === "object" ? state : {};
  } catch {
    return {};
  }
}

async function readToken() {
  try {
    const token = fs.readFileSync(TOKEN_FILE, "utf8").trim();
    if (token.length >= 20) return token;
  } catch {
    // handled below
  }
  throw new Error(`no token in ${TOKEN_FILE}: run "node fetcher/fetch.mjs pair" first`);
}

/** One run: "dry-run" or "push". Returns { failed, held }; the options are for the tests. */
export async function run(mode, { today = dutchDay(new Date().toISOString()), stateFile = STATE_FILE, origin = ORIGIN, token = null, post = fetch, say = log, shops = SHOPS, ah, folder } = {}) {
  say(`${mode}: fetching for ${today} (AH + ${shops.length} folder shops)`);
  const state = readState(stateFile);
  const { sources, offers, dropped, good, failed, held, keep } = await collect(today, { shops, ah, folder, state });
  for (const f of failed) say("FAILED", `${f.id}: ${f.error} (its offers are kept)`);
  for (const h of held) {
    if (h.last) say(`suspicious, kept: ${h.id} returned ${h.count} offers (last good: ${h.last.count} on ${h.last.day})`);
    else say(`no offers from ${h.id}: nothing replaced`);
  }
  say("sources", JSON.stringify(sources));
  say("dropped", JSON.stringify(dropped));
  say("offers per store", JSON.stringify(countByStore(offers)));
  say(`total ${offers.length}`);
  if (mode === "dry-run") {
    const shown = new Set();
    for (const o of offers) {
      if (shown.has(o.store)) continue;
      shown.add(o.store);
      say("sample", JSON.stringify(o));
    }
    return { failed, held };
  }
  if (!good.length) throw new Error("no store gave offers: not pushed");
  if (!Object.keys(state).length && offers.length < MIN_OFFERS) throw new Error(`only ${offers.length} offers: not pushed`);
  const res = await post(`${origin}/api/offers/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? await readToken()}` },
    body: JSON.stringify({ offers, keep }),
    signal: AbortSignal.timeout(120_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`sync refused: HTTP ${res.status} ${body.error ?? ""}`);
  say("synced", JSON.stringify(body));
  for (const g of good) state[g.id] = { count: g.count, day: today, names: g.names };
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));
  return { failed, held };
}

/**
 * Pairs this server as a device with a code typed on stdin and keeps the token
 * in `file` (mode 600). Used for "Thuisserver" (fetcher code) here and for
 * "Thuisserver AH" (importer code) by fetcher/ah_import.mjs.
 */
export async function pairDevice({ origin = ORIGIN, file, label, prompt }) {
  if (fs.existsSync(file) && !process.argv.includes("--force")) {
    throw new Error(`${file} exists; add --force to pair again`);
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const code = (await new Promise((r) => rl.question(prompt, r))).trim();
  rl.close();
  const res = await fetch(`${origin}/api/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ code, label }),
  });
  if (!res.ok) throw new Error(`pairing failed: HTTP ${res.status}`);
  const token = res.headers.getSetCookie().map((c) => c.match(/^kd=([^;]+)/)?.[1]).find(Boolean);
  if (!token) throw new Error("pairing gave no token");
  fs.writeFileSync(file, `${token}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  console.log(`Linked as "${label}". Token saved in ${file} (mode 600).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  try {
    if (mode === "dry-run" || mode === "push") {
      if ((await run(mode)).failed.length) process.exitCode = 1;
    }
    else if (mode === "pair") await pairDevice({ file: TOKEN_FILE, label: "Thuisserver", prompt: "Fetcher code (6 digits): " });
    else {
      console.log("Usage: node fetcher/fetch.mjs dry-run|push|pair  (see the top of this file)");
      process.exitCode = 2;
    }
  } catch (e) {
    log("FAILED", e.message);
    process.exitCode = 1;
  }
}
