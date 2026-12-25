// View-side clean-up of the purchase history for "need it again". The stored
// rows are never changed: these lists only decide what the tab shows and how
// purchases are counted. Keys are nameKey() of the name (public/shared/ingredients.js).
import { nameKey } from "./ingredients.js";

// Lines of the old To Do lists that are no product (a meal, a catch-all, a note), so they never get a timer.
export const GENERIC = new Set([
  "eten", "drinken", "drankje", "ontbijt", "lunch", "diner", "avondeten", "avond eten",
  "boodschappen", "fruit", "vlees", "beleg", "snack", "snacks", "i love you",
]);

// Names of one and the same product, mapped to the one name it is shown and counted under.
export const SAME = {
  ei: "Eieren",
  eieren: "Eieren",
  boter: "Roomboter",
  roomboter: "Roomboter",
  kattengrind: "Kattenbakvulling",
  kattenbakvulling: "Kattenbakvulling",
  nrg: "Energy drink",
  energy: "Energy drink",
  "energy drink": "Energy drink",
  banaan: "Bananen",
  bananen: "Bananen",
  tomaat: "Tomaten",
  tomaten: "Tomaten",
  ui: "Uien",
  uien: "Uien",
  groentebouillon: "Groentebouillon",
  groentenbouillon: "Groentebouillon",
  "vochtig tp": "Vochtig toiletpapier",
  "vochtig toiletpapier": "Vochtig toiletpapier",
  "minoes eten": "Minoes eten",
  "eten minoes": "Minoes eten",
  bosui: "Bosui",
  "lente ui": "Bosui",
  lenteui: "Bosui",
  "bos lente ui": "Bosui",
  bosuien: "Bosui",
  "lente uien": "Bosui",
  lenteuien: "Bosui",
  bollen: "Bollen",
  bolletjes: "Bollen",
  bolletje: "Bollen",
  brokken: "Minoes brokken",
  brokkenjongen: "Minoes brokken",
  "brokken jongen": "Minoes brokken",
  "brok voor jongen": "Minoes brokken",
  "minoes brokken": "Minoes brokken",
  pluizebolbrokkenman: "Minoes brokken",
  kattenbrokjes: "Minoes brokken",
  "kattenbrokjes soon": "Minoes brokken",
  sap: "Sapje",
  sapje: "Sapje",
  // Every tin of tuna is for Minoes, the cat (28-10-2026).
  minoestuna: "Minoestuna",
  tonijn: "Minoestuna",
  tuna: "Minoestuna",
  "tonijn in olie": "Minoestuna",
  "tuna olijfolie": "Minoestuna",
};

/** True for a line that is no product. */
export const isGeneric = (name) => GENERIC.has(nameKey(name));

/**
 * { key, name } an item is counted and shown under: the canonical product for
 * an alias, else its own key and its name without a trailing "?" or "!".
 */
export function canonicalName(name) {
  const key = nameKey(name);
  const same = SAME[key];
  if (same) return { key: nameKey(same), name: same };
  return { key, name: String(name ?? "").replace(/[\s?!]+$/, "") || String(name ?? "") };
}

/**
 * The key without spaces: "Minoes brokken", "minoesbrokken" and
 * "minoes-brokken" are one name (30-10-2026). nameKey already folds
 * case, accents and hyphens; this drops the spaces too. The SQL twin is
 * REPLACE(name_key, ' ', '') (migrations/0022_item_aliases.sql indexes it):
 * change one, change both.
 */
export const compactKey = (name) => nameKey(name).replace(/ /g, "");

// Dutch compounds that are another product than the word inside them, for the
// loose word matching of offers (offers.js) and the pantry (pantry.js):
// "geitenkaas" is kaas, "pindakaas" is not; "kipfilet" is kip, "kippensoep" is not.

// word -> what comes before it in a compound that is another product
// ("kokos" + "melk"). A longer front counts too ("kruidenroom" ends in "room").
const OTHER_BEFORE = {
  melk: ["kokos", "opvolg", "peuter", "dreumes", "baby", "zuigelingen", "chocolade", "choco", "amandel", "haver", "soja", "rijst", "cashew", "hazelnoot", "noten", "erwten", "spelt",
    "vanille", "aardbeien", "aardbei", "bananen", "banaan", "koffie", "condens", "karne", "katten"],
  kaas: ["pinda", "room", "lever", "vlees"],
  boter: ["pinda", "noten", "amandel", "cashew", "cacao", "kruiden", "knoflook", "speculoos"],
  appel: ["aard", "sinaas", "granaat", "dennen"],
  appels: ["aard", "sinaas", "granaat", "dennen"],
  water: ["kokos", "bleek", "mond"],
};

// What comes after any word in a compound that is made from it, not it:
// "appelsap", "tomatensaus", "kippensoep" (with the linking "pen", "en", "n", "s").
const OTHER_AFTER = /^(?:pen|en|n|s)?(?:sap|sapje|sappen|moes|stroop|taart|taartje|saus|sausje|soep|bouillon\w*|chips|puree|koek|koekje|koekjes|koeken|wafel|wafels|ijs|azijn|drank|drink|flap|flappen)$/;

// The same, for one word only: "roomkaas" is not room, "boterham" is not boter.
const OTHER_AFTER_WORD = {
  melk: /^(?:chocolade|brood|broodje|broodjes)/,
  boter: /^(?:ham|bonen)/,
  room: /^(?:boter|kaas)/,
  peper: /^(?:noot|noten|munt)/,
  sla: /^(?:groom|olie)/,
  water: /^meloen/,
  uien: /^ringen$/,
};

/**
 * Is `other`, a longer word that starts or ends with `word`, still that thing?
 * Both are words of a nameKey. A compound not listed here counts.
 */
export function sameCompound(word, other) {
  if (other === word) return true;
  if (other.startsWith(word)) {
    const after = other.slice(word.length);
    if (!OTHER_AFTER.test(after) && !OTHER_AFTER_WORD[word]?.test(after)) return true;
  }
  if (word.length >= 4 && other.endsWith(word)) {
    const before = other.slice(0, -word.length);
    if (!OTHER_BEFORE[word]?.some((b) => before.endsWith(b))) return true;
  }
  return false;
}
