// Which household item a recipe's ingredient line means (30-10-2026:
// a recipe imported by Claude barely touched the pantry: "wit patentbloem"
// was not Bloem, "half-om-halfgehakt" not Gehakt, "ei, losgeklopt" not
// Eieren). One resolver for the pantry's cooking (cookPlan, so cookTakes,
// cookPending and listCover), the "Op de lijst" sheet, the MCP
// kitchen_recipe_to_list and "product voor dit recept".
//
// Pure and deterministic. The candidate names of an ingredient, most specific
// first; the first one the household knows wins:
//   exact      the name with its preparation taken off ("melk, lauwwarm" is
//              "melk"), as an item, an alias or the same without spaces (findItem)
//   same       its canonical name (SAME in item-names.js: "ei" is "Eieren")
//   number     the last word singular or plural ("beschuiten" -> "beschuit")
//   plain      without words that do not change the product (FREE: "wit",
//              "gemalen", "instant", "verse", "grote"...)
//   compound   an explicit variety of a product (VARIETIES: "half-om-half-",
//              "runder-" and "varkensgehakt" are gehakt, "patentbloem" is bloem)
//   general    without a fat word (MODIFIERS: "volle melk" is "melk" when the
//              household has no "Volle melk")
//   english    last of all, an English kitchen word through the small lexicon
//              (ingredient-lexicon.js: "corn starch" is "maizena"); every Dutch
//              translation runs through the same steps above
// Never a typo-fuzzy match, never a word added ("melk" never becomes "Volle
// melk"), never a colour dropped ("rode ui" is not Uien, "rode peper" is no
// pepper). A name the household does not know resolves to null.
// A line of alternatives ("cheddar of goudse kaas", "kippenbouillon,
// groentebouillon of water", "kippen- of runderbouillon") means one of them,
// so it resolves only when every alternative is the same item (Thomas,
// 30-10-2026: "nasi of wokgroenten" took the wokgroenten); else nothing, and
// cooking takes nothing for it.
import { nameKey, splitPrep } from "./ingredients.js";
import { canonicalName, isGenericKey } from "./item-names.js";
import { findItem, aliasTarget } from "./item-find.js";
import { dutchNames } from "./ingredient-lexicon.js";

/** Words that never change which product is meant. "witte" is a colour (witte bonen) and stays; "wit" is flour or bread. */
export const FREE = new Set([
  "wit", "gemalen", "instant", "vers", "verse", "groot", "grote", "klein", "kleine", "middelgrote", "flinke",
  "biologisch", "biologische", "bio", "fijne", "grove", "extra", "vierge", "gedroogd", "gedroogde",
  "ongezouten", "zacht", "zachte", "koud", "koude", "warm", "warme", "lauwwarm", "lauwwarme", "hele", "heel",
  "rijpe", "rijp", "losse", "fresh", "fine", "coarse", "ground", "large", "small", "medium",
  // A lighter version is the same thing to buy when the household has no own "light" item ("kokosmelk light").
  "light", "lite",
]);

/** Words that do change the product, dropped only when the household has nothing more specific. */
export const MODIFIERS = new Set(["volle", "halfvolle", "magere"]);

/**
 * Compound names that are a variety of one product, as [prefix, product]
 * (no spaces, nameKey form). Explicit on purpose: "in the name" is not "the
 * same thing" (kokosmelk is no melk, pindakaas no kaas, sojasaus no saus).
 */
export const VARIETIES = [
  ["halfomhalf", "gehakt"], ["runder", "gehakt"], ["rund", "gehakt"], ["varkens", "gehakt"], ["kalfs", "gehakt"],
  ["patent", "bloem"], ["tarwe", "bloem"],
  ["zee", "zout"], ["keuken", "zout"], ["tafel", "zout"],
  ["kristal", "suiker"],
  ["scharrel", "eieren"], ["scharrel", "ei"],
];

const VOWELS = /[aeiou]/;

/** The last word singular and plural, Dutch and English: beschuiten -> beschuit, kip -> kippen, tomaat -> tomaten. */
export function numberForms(word) {
  const w = String(word ?? "");
  if (w.length < 2) return [];
  // Two letters only take a plural: "ui" -> "uien".
  if (w.length === 2) return VOWELS.test(w) ? [`${w}en`] : [];
  const out = [];
  // "uien" -> "ui" (30-10-2026: "rode uien" did not find Rode ui): a two-vowel stem.
  if (w.length === 4 && w.endsWith("en") && /^[aeiou]{2}$/.test(w.slice(0, 2))) return [w.slice(0, 2)];
  if (w.endsWith("en") && w.length >= 5) {
    const stem = w.slice(0, -2);
    out.push(stem);
    if (/([^aeiou])\1$/.test(stem)) out.push(stem.slice(0, -1));             // kippen -> kip
    const m = stem.match(/^(.*[^aeiou])([aeiou])([^aeiou])$/);
    if (m) out.push(`${m[1]}${m[2]}${m[2]}${m[3]}`);                        // tomaten -> tomaat, bonen -> boon
  } else if (w.endsWith("s") && !w.endsWith("ss") && w.length >= 4) {
    out.push(w.slice(0, -1));                                                // champignons -> champignon
  } else {
    out.push(`${w}en`, `${w}s`);
    const doubled = w.match(/^(.*[^aeiou])([aeiou])([^aeiouwy])$/);
    if (doubled) out.push(`${w}${doubled[3]}en`);                            // kip -> kippen
    const long = w.match(/^(.*)([aeiou])\2([^aeiou])$/);
    if (long) out.push(`${long[1]}${long[2]}${long[3]}en`);                  // tomaat -> tomaten
  }
  return out.filter((x) => x.length >= 2 && VOWELS.test(x));
}

/** The name of an ingredient without how it is prepared, as a key: "melk, lauwwarm" -> "melk". */
export function ingredientKey(name) {
  return nameKey(splitPrep(name).name);
}

const dropWords = (key, set) => key.split(" ").filter((w) => !set.has(w)).join(" ");

function varietyOf(key) {
  const compact = key.replace(/ /g, "");
  for (const [prefix, product] of VARIETIES) {
    if (compact.startsWith(prefix) && compact.slice(prefix.length) === product) return product;
  }
  // The variety as the last word of a longer name: "biologisch rundergehakt".
  const words = key.split(" ");
  if (words.length > 1) {
    const last = varietyOf(words.at(-1));
    if (last) return [...words.slice(0, -1), last].join(" ");
  }
  return null;
}

const ALTERNATIVE = /\s(?:en\/of|of|or)\s/i;

/**
 * The alternatives of a line without its preparation: "cheddar of goudse
 * kaas" -> ["cheddar", "goudse kaas"], "kip, rund of varken" -> three; null
 * for a line that names one thing. A half word ("kippen-" of "kippen- of
 * runderbouillon") stays as it is, with its hyphen: it never resolves.
 */
export function alternativesOf(name) {
  const plain = splitPrep(name).name;
  if (!ALTERNATIVE.test(plain)) return null;
  return plain.split(/\s*,\s*|\s+(?:en\/of|of|or)\s+/i).map((x) => x.trim()).filter(Boolean);
}

/**
 * Every name an ingredient could mean, most specific first: [{ key, how }].
 * "X of Y" lists each alternative in turn (resolveName only takes a hit
 * all alternatives share). Keys are nameKey form, without duplicates and
 * without GENERIC lines ("vlees" is no product).
 */
export function matchKeys(name) {
  const out = [];
  const seen = new Set();
  const push = (key, how) => {
    const k = String(key ?? "").replace(/\s+/g, " ").trim();
    if (!k || seen.has(k) || isGenericKey(k)) return;
    seen.add(k);
    out.push({ key: k, how });
    const same = canonicalName(k).key;
    if (same !== k && !seen.has(same)) {
      seen.add(same);
      out.push({ key: same, how: how === "exact" ? "same" : how });
    }
  };
  const withNumber = (key, how) => {
    push(key, how);
    const words = key.split(" ");
    // "mango's" is "mango s" as a key.
    if (words.length > 1 && words.at(-1) === "s") push(words.slice(0, -1).join(" "), "number");
    for (const form of numberForms(words.at(-1))) push([...words.slice(0, -1), form].join(" "), how === "exact" ? "number" : how);
  };
  const base = ingredientKey(name);
  const alternatives = base.includes(" of ") ? base.split(" of ").map((x) => x.trim()).filter(Boolean) : [base];
  for (const alt of alternatives) {
    withNumber(alt, "exact");
    const plain = dropWords(alt, FREE);
    if (plain && plain !== alt) withNumber(plain, "plain");
    for (const k of [alt, plain]) {
      const v = k && varietyOf(k);
      if (v) withNumber(v, "compound");
    }
    const general = plain && dropWords(plain, MODIFIERS);
    if (general && general !== plain) {
      withNumber(general, "general");
      const v = varietyOf(general);
      if (v) withNumber(v, "compound");
    }
  }
  // Last: the English kitchen words as their Dutch names, after every Dutch step of every alternative.
  for (const alt of alternatives) {
    const plain = dropWords(alt, FREE);
    const english = dutchNames(alt);
    for (const dutch of english.length ? english : plain && plain !== alt ? dutchNames(plain) : []) {
      withNumber(dutch, "english");
      const dutchPlain = dropWords(dutch, FREE);
      if (dutchPlain && dutchPlain !== dutch) withNumber(dutchPlain, "english");
    }
  }
  return out;
}

/**
 * The first candidate of `name` that `find(key)` knows: { target, key, how }
 * or null. `find` is a function key -> anything truthy (an item, a group of
 * pantry rows). A line of alternatives: the hit when every alternative finds
 * the same item, else null.
 */
export function resolveName(name, find) {
  const alternatives = alternativesOf(name);
  if (!alternatives) return resolveOne(name, find);
  let first = null;
  for (const alt of alternatives) {
    const hit = /-$/.test(alt) ? null : resolveOne(alt, find);
    if (!hit || (first && !sameTarget(first.target, hit.target))) return null;
    first ??= hit;
  }
  return first;
}

function resolveOne(name, find) {
  for (const { key, how } of matchKeys(name)) {
    const target = find(key);
    if (target) return { target, key, how };
  }
  return null;
}

/** An item, or the pantry's { item, rows } for one: the same when it is the same item. */
const targetId = (t) => t?.item !== undefined ? t.item?.id ?? null : t?.id ?? null;
const sameTarget = (a, b) => a === b || (targetId(a) !== null && targetId(a) === targetId(b));

/** key -> the household's live item for it (findItem: name, alias, merged name, without spaces), memoised for one pass. */
export function itemFinder(data) {
  // A view without keys (a hand-made one) gets them from the names.
  const raw = data?.items ?? {};
  const keyed = Object.values(raw).every((i) => !i || typeof i.name_key === "string");
  const items = keyed ? raw : Object.fromEntries(Object.entries(raw).filter(([, i]) => i)
    .map(([id, i]) => [id, typeof i.name_key === "string" ? i : { ...i, name_key: nameKey(i.name) }]));
  const aliases = Object.fromEntries(Object.entries(data?.aliases ?? {}).filter(([, a]) => a && typeof a.name_key === "string"));
  const state = { items, aliases };
  const memo = new Map();
  return (key) => {
    if (!memo.has(key)) memo.set(key, findItem(state, key));
    return memo.get(key);
  };
}

/** The item an ingredient means in `data` ({ items, aliases }), or null. */
export function resolveIngredient(name, data, find = itemFinder(data)) {
  const hit = resolveName(name, find);
  return hit ? { item: hit.target, key: hit.key, how: hit.how } : null;
}

// Salt and pepper and the like: a line of only these is split, never one item "zout en peper".
const BASIC_PARTS = /^(?:(?:grof |fijn |zee|keuken)?zout|(?:zwarte |witte |verse )?peper(?: uit de molen)?|olie|olijfolie|suiker)$/;

/**
 * What an ingredient line puts on the list: [{ item, title }] with the
 * household's item when it has one (title its name) and else the name
 * without its preparation. "zout en peper" and "olie, peper en zout" are one
 * line per thing when every part is an item or a cooking basic; anything
 * else is one line.
 */
export function listTargets(name, data, find = itemFinder(data)) {
  const one = (text) => {
    const r = resolveIngredient(text, data, find);
    return r ? { item: r.item, title: r.item.name } : { item: null, title: splitPrep(text).name || String(text ?? "") };
  };
  const whole = resolveIngredient(name, data, find);
  if (whole) return [{ item: whole.item, title: whole.item.name }];
  const parts = splitPrep(name).name.split(/\s*,\s*|\s+(?:en|and|&)\s+/i).map((x) => x.trim()).filter(Boolean);
  if (parts.length > 1 && parts.every((p) => resolveIngredient(p, data, find) || BASIC_PARTS.test(ingredientKey(p)))) {
    const out = [];
    for (const t of parts.map(one)) if (!out.some((x) => (x.item && x.item === t.item) || nameKey(x.title) === nameKey(t.title))) out.push(t);
    return out;
  }
  return [one(name)];
}

/**
 * The open list line an ingredient is already on, or null (06-11-2026:
 * "sojasaus stond al op mn lijst"). The ingredient resolves to the household's
 * item the same way the sheet adds it (so "Soja saus" is the item "Sojasaus");
 * a line counts when it is open (not in the basket, not deleted) and its item
 * is that item or one merged into it. A line that is several things ("zout en
 * peper") or no known item is never "already on".
 */
export function alreadyOnList(name, data, find = itemFinder(data)) {
  const hit = resolveIngredient(name, data, find);
  if (!hit) return null;
  const items = data?.items ?? {};
  for (const e of Object.values(data?.entries ?? {})) {
    if (!e || e.deleted_at || e.checked_at || !e.item_id) continue;
    if (e.item_id === hit.item.id) return e;
    const target = aliasTarget(items, items[e.item_id]);
    if (target && target.id === hit.item.id) return e;
  }
  return null;
}
