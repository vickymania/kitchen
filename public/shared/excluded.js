// Things the household never wants suggested, from any source: purchase
// history, receipts, bonus or folder offers. Every feature that proposes
// something to buy runs its candidates through this.
//
// The words are private household data, and this file is served to anyone, so
// it holds none. Whoever starts registers them with setExcludedWords before
// anything asks: private/register.js for the worker, the MCP server, the
// fetcher and the tools; public/app/store.js for the browser (the list comes
// with GET /api/me and is kept on the phone); tests/never-suggest.mjs for the
// tests. Asking without a list throws: a filter that silently lets everything
// through is worse than one that stops.
import { nameKey } from "./ingredients.js";

/** An empty list: a browser that is not paired, or a guest's, has nothing to filter. */
export const NO_WORDS = Object.freeze({ WORDS: [], PHRASES: [], ENDINGS: [], LOOKALIKE: null, CATEGORY_KINDS: {}, VAGUE_NAMES: [] });

let list = null;

/** A pattern as a RegExp: from a RegExp, its source, or { source, flags } (the JSON form). */
function pattern(p) {
  if (!p) return null;
  return typeof p === "object" && !(p instanceof RegExp) ? new RegExp(p.source, p.flags) : new RegExp(p);
}

/** Register the never-suggest list (a module's exports or the answer of excludedWordsJson). */
export function setExcludedWords(words) {
  if (!Array.isArray(words?.WORDS)) throw new Error("never-suggest list: WORDS is missing");
  list = {
    words: new Set(words.WORDS),
    phrases: [...(words.PHRASES ?? [])],
    endings: [...(words.ENDINGS ?? [])],
    lookalike: pattern(words.LOOKALIKE),
    categoryKinds: { ...(words.CATEGORY_KINDS ?? {}) },
    vagueNames: [...(words.VAGUE_NAMES ?? [])],
  };
}

export const hasExcludedWords = () => list !== null;

/** The registered list; throws when there is none. Servers call it at start. */
export function requireExcludedWords() {
  if (!list) throw new Error("The never-suggest list is not registered: import private/register.js first.");
  return list;
}

/** What a phone needs of the registered list, as plain JSON (setExcludedWords reads it back). */
export function excludedWordsJson() {
  const l = requireExcludedWords();
  return {
    WORDS: [...l.words], PHRASES: l.phrases, ENDINGS: l.endings,
    LOOKALIKE: l.lookalike && { source: l.lookalike.source, flags: l.lookalike.flags },
    CATEGORY_KINDS: l.categoryKinds,
  };
}

/** Does this product or list line name something the household never wants suggested? */
export function isExcluded(name) {
  const { words, phrases, endings } = requireExcludedWords();
  const key = nameKey(name);
  if (!key) return false;
  if (phrases.some((p) => ` ${key} `.includes(` ${p} `))) return true;
  return key.split(" ").some((w) => words.has(w) || w.length > 5 && endings.some((e) => w.endsWith(e)));
}

/** A look-alike of an excluded thing (the list's own pattern): the importers leave it out too. */
export function isExcludedLookalike(name) {
  const { lookalike } = requireExcludedWords();
  return Boolean(lookalike) && lookalike.test(String(name ?? ""));
}

/** The kind of a shop category that only holds excluded things, or undefined (product-kinds.js). */
export function excludedCategoryKind(key) {
  const { categoryKinds } = requireExcludedWords();
  return Object.hasOwn(categoryKinds, key) ? categoryKinds[key] : undefined;
}

/** Old list titles too vague to be an item name of their own (tools/import_ah.mjs). */
export const isExcludedVagueName = (key) => requireExcludedWords().vagueNames.includes(key);
