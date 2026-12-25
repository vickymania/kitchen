// View-side clean-up of the purchase history for "need it again". The stored
// rows are never changed: these lists only decide what the tab shows and how
// purchases are counted. Keys are nameKey() of the name (public/shared/ingredients.js).
import { nameKey } from "./ingredients.js";

// Lines of the old To Do lists that are no product (a meal, a catch-all, a note), so they never get a timer.
export const GENERIC = new Set([
  "eten", "drinken", "drankje", "ontbijt", "lunch", "diner", "avondeten", "avond eten",
  "boodschappen", "fruit", "vlees", "beleg", "snack", "snacks",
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
  sap: "Sapje",
  sapje: "Sapje",
};

// Names that only mean something in this household (the pet's food, an old
// list's in-joke) are private data and this file is served to anyone, so they
// are not here. Like the never-suggest list (excluded.js) whoever starts
// registers them: private/register.js on servers and in tools,
// public/app/store.js on a phone (they come with GET /api/me),
// tests/never-suggest.mjs in the tests. Unlike that list, asking without them
// is fine: the generic tables above answer alone.

/** No household names: a browser that is not paired, or a guest's. */
export const NO_NAMES = Object.freeze({ SAME: {}, GENERIC: [], KINDS: {} });

let household = null;
let same = new Map(Object.entries(SAME));
let generic = GENERIC;
let kinds = [];

/** Register the household's names (a module's exports or the answer of householdNamesJson). */
export function setHouseholdNames(names) {
  if (!names?.SAME || typeof names.SAME !== "object") throw new Error("household names: SAME is missing");
  household = { SAME: { ...names.SAME }, GENERIC: [...(names.GENERIC ?? [])], KINDS: { ...(names.KINDS ?? {}) } };
  same = new Map([...Object.entries(SAME), ...Object.entries(household.SAME)]);
  generic = new Set([...GENERIC, ...household.GENERIC]);
  kinds = Object.entries(household.KINDS);
}

export const hasHouseholdNames = () => household !== null;

/** The registered names, as plain JSON for a phone; throws when there are none. Servers call it at start. */
export function householdNamesJson() {
  if (!household) throw new Error("The household names are not registered: import private/register.js first.");
  return household;
}

/** Every name products are shown under (the values of SAME, the household's included). */
export const canonicalNames = () => [...new Set(same.values())];

/** The kind the household gives a name key ("cat snack" is "pet"), or null (product-kinds.js). */
export const householdKind = (key) => kinds.find(([words]) => ` ${key} `.includes(` ${words} `))?.[1] ?? null;

/** True for a line that is no product, by its nameKey. */
export const isGenericKey = (key) => generic.has(key);
/** True for a line that is no product. */
export const isGeneric = (name) => isGenericKey(nameKey(name));

/**
 * { key, name } an item is counted and shown under: the canonical product for
 * an alias, else its own key and its name without a trailing "?" or "!".
 */
export function canonicalName(name) {
  const key = nameKey(name);
  const known = same.get(key);
  if (known) return { key: nameKey(known), name: known };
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
  cola: ["ru"],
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

// The head of a Dutch compound is its END: "geitenkaas" is a cheese, but
// "kaasfondue" is a fondue. So a word that only STARTS a compound is that
// thing in these forms alone: a plural or inflection ("appels", "tomaten"),
// or a cut or shape of it ("kipfilet", "kaasplakken"). A prepared dish of it
// ("kiprollade", "kipburger", "kaasplateau") is not.
const INFLECTED = /^(?:s|en|n|e|je|jes|tje|tjes|pje|pjes)$/;
const CUTS = "filets?|dij|dijen|dijfilets?|haas|haasjes|bout|bouten|poot|poten|vleugels?|drumsticks|braadsticks|kluifjes|medaillons|gehakt|"
  + "plak|plakken|plakjes|blokje|blokjes|stuk|stukken|stukjes|reepjes|schijfjes|partjes|puntjes|varianten";
const SAME_AFTER = new RegExp(`^(?:pen|en|n|s)?(?:${CUTS})$`);
const CUT_AT_END = new RegExp(`(?:${CUTS})$`);
// The same, for one word only: coffee in any shape is coffee, "deo" is deodorant.
const SAME_AFTER_WORD = {
  koffie: /^(?:bonen?|pads|cups|capsules)$/,
  balsamico: /^azijn$/,
  chocolade: /^(?:reep|repen)$/,
  deo: /^dorants?$/,
  drop: /^toren$/,
  hagelslag: /^mix$/,
  kaas: /^specialiteiten$/,
  mayo: /^naise$/,
  rucola: /^melange$/,
  salade: /^schotels?$/,
  sla: /^melanges?$/,
  snoep: /^rol(?:len)?$/,
  soep: /^pakket(?:ten)?$/,
  wasmiddel: /^(?:capsules|pods|tabs)$/,
  zalm: /^(?:zijden?|moot|moten)$/,
};
// More fronts that make it another product, for what an offer is about only
// (OTHER_BEFORE also decides which offers are stored at all).
const OTHER_KIND_BEFORE = {
  kaas: ["smeer"],
  brood: ["gehakt", "worsten", "breek", "borrel", "party", "feest", "karamel", "vruchten"],
  bollen: ["olie", "gehakt", "vet"],
  broodjes: ["worsten", "saucijzen", "snack", "kaas", "frikandel", "chocolade"],
  pasta: ["tand", "kleef", "speculoos", "hazelnoot", "choco", "chocolade", "curry", "tomaten", "miso", "pinda", "noten"],
  siroop: ["hoest", "kinder", "ahorn", "koffie"],
  suiker: ["poeder", "vanille", "kaneel"],
  saus: ["dessert"],
  cake: ["cheese"],
  munt: ["peper"],
  koffie: ["ijs"],
  shampoo: ["droog"],
  wasmiddel: ["af", "vaat"],
  uien: ["tr", "l"],
};
// An inflection that is another product: a "broodje" is not bread.
const OTHER_INFLECTION = { brood: /^jes?$/, kip: /^s$/ };

/**
 * Is `other` (a word of a nameKey) the thing `word`, or a kind or cut of it?
 * Stricter than sameCompound(): what offers go by (offers.js).
 */
export function isKindOf(word, other) {
  if (other === word) return true;
  if (other.startsWith(word)) {
    const after = other.slice(word.length);
    // "blokken", "kippen": the last consonant doubles before "en".
    if ((INFLECTED.test(after) || after === `${word.at(-1)}en`) && !OTHER_INFLECTION[word]?.test(after)) return true;
    if (SAME_AFTER.test(after) || SAME_AFTER_WORD[word]?.test(after)) return true;
  }
  if (word.length < 4 || !other.endsWith(word)) return false;
  const before = other.slice(0, -word.length);
  return ![...(OTHER_BEFORE[word] ?? []), ...(OTHER_KIND_BEFORE[word] ?? [])].some((b) => before.endsWith(b));
}

/** "kip- en kalkoenblokjes", "melk- of witte chocolade": the stem `stem` of a compound ending as `last` does. */
export function elidedKindOf(word, stem, last) {
  const cut = last.match(CUT_AT_END)?.[0];
  if (isKindOf(word, stem + last) || (cut && isKindOf(word, stem + cut))) return true;
  return stem === word && Boolean(SAME_AFTER_WORD[word]) && [...last].some((_, i) => SAME_AFTER_WORD[word].test(last.slice(i)));
}
