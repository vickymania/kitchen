// Deals (phase 3, 28-10-2026): this week's AH bonus and the folders of
// other stores, fetched once a day on the home server (fetcher/) and
// synced to the phones like any other row. This file decides what an offer
// is, how it is keyed, when it counts and which list line it is about, for
// the fetcher, the worker and the phone alike.
//
// An offer: { store, name, brand, size, deal, price_cents, valid_from,
// valid_until, category, source }. Days are "YYYY-MM-DD" in Dutch time; valid_until
// is the last day it holds. Never an excluded thing (public/shared/excluded.js).
import { nameKey } from "./ingredients.js";
import { isExcluded } from "./excluded.js";
import { canonicalName, isGeneric, sameCompound, isKindOf, elidedKindOf } from "./item-names.js";
import { kindFits, kindFromCategory, kindFromName, productKind } from "./product-kinds.js";
import { canonicalStore, isStoreName, sameStore } from "./stores.js";

export const OFFER_FIELDS = ["store", "name", "brand", "size", "deal", "price_cents", "valid_from", "valid_until", "category", "source"];

/**
 * Where an offer comes from besides the folders (null: the AH bonus and the
 * allefolders folders, fetcher/fetch.mjs). "lidl_plus": one of Thomas's own
 * Lidl Plus coupons (fetcher/lidl_import.mjs), which he must activate in the
 * Lidl Plus app. /api/offers/sync replaces one source's set at a time.
 */
export const LIDL_PLUS = "lidl_plus";
export const OFFER_SOURCES = [LIDL_PLUS];

/** A coupon he must activate in the Lidl Plus app before it counts at the till. */
export const isCoupon = (o) => o?.source === LIDL_PLUS;

const TEXT_LIMITS = { store: 40, name: 160, brand: 80, size: 40, deal: 120, category: 80 };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Name, brand and category are each checked: the word list may name a brand or a category. */
export function isExcludedOffer(offer) {
  const parts = [offer?.name, offer?.brand, offer?.category, `${offer?.brand ?? ""} ${offer?.name ?? ""}`];
  return parts.some((s) => s && isExcluded(s));
}

/** A clean offer, or null when it is unusable or about an excluded thing. */
export function cleanOffer(raw) {
  if (!raw || typeof raw !== "object") return null;
  const out = {};
  for (const f of Object.keys(TEXT_LIMITS)) {
    const v = typeof raw[f] === "string" ? raw[f].replace(/\s+/g, " ").trim().slice(0, TEXT_LIMITS[f]) : "";
    out[f] = v || null;
  }
  if (!out.store || !out.name) return null;
  const price = raw.price_cents;
  out.price_cents = Number.isInteger(price) && price >= 0 && price < 1_000_000 ? price : null;
  for (const f of ["valid_from", "valid_until"]) out[f] = typeof raw[f] === "string" && DAY.test(raw[f]) ? raw[f] : null;
  // Without an end it would never expire.
  if (!out.valid_until) return null;
  if (out.valid_from && out.valid_from > out.valid_until) return null;
  out.source = OFFER_SOURCES.includes(raw.source) ? raw.source : null;
  if (isExcludedOffer(out)) return null;
  return out;
}

/**
 * One row per store and product: next week's deal on the same product
 * updates that row instead of adding one and tombstoning another.
 */
export const offerKey = (o) => [o.store, o.name, o.brand ?? "", o.size ?? ""].map((s) => nameKey(s)).join("|");

/** Shown and weighed only from its first to its last day. */
export const isCurrent = (o, today) => !o.deleted_at && (!o.valid_from || o.valid_from <= today) && o.valid_until >= today;

/** The synced offers that count today, never an excluded thing. */
export function currentOffers(offers, today) {
  return Object.values(offers ?? {}).filter((o) => o && isCurrent(o, today) && !isExcludedOffer(o));
}

/** What the wizard weighs: [{ name, category, until }]. */
export function wizardBonus(offers, today) {
  return currentOffers(offers, today).map((o) => ({ name: o.name, category: o.category, until: o.valid_until }));
}

const words = (key) => key.split(" ").filter(Boolean);
const offerWords = new WeakMap();

function wordsOf(offer) {
  let w = offerWords.get(offer);
  if (!w) offerWords.set(offer, (w = words(nameKey(`${offer.brand ?? ""} ${offer.name}`))));
  return w;
}

// What an offer is ABOUT (25-12-2026: match on the kind of product,
// a wrong offer is worse than none). Its name is cut where it says what the
// thing is with, in or for, and split into its alternatives ("Kaas of boter").

const CUT = /\s(?:met|in|op|uit|voor|zonder|als|van de versafdeling)(?:\s.*)?$/i;
const SPLIT = /\s*[,&+]\s*|\s+(?:of|en)\s+/i;
// Brands and names that hold a product's word and are not it, unless the line
// says them too. A compound brand ("Melkunie") is no form of the word anyway.
const MISLEADING = /\b(?:zwarte kip|echte boter|heks nkaas|choc\w* chips|lava cake|pittige pepers)\b/g;
// Folder lines that are no groceries, whatever words they use.
const NOT_GROCERIES = /\b(?:lego|ravensburger|dreamiez|megableu|colorino|puzzel|giftset|geschenkset|gift set|cadeaupakket|papieren kerst\w*|bites for birds)\b/;
// A dish made of it, unless the line says so too ("Witte bonen in saus").
const PREPARED = /\b(?:in bladerdeeg|en croute|in saus|hasselback|gestoofde)\b/;
// Another thing next to the line's word: that one is what is sold ("Donut chocolade").
const OTHER_THING = /(?:brood|broodjes|koek|koekjes|koeken|biscuits|mousse|souffle|cakes?|donuts?|cronuts|dessert|dessertglaasjes|gebak|gebakjes|taart|taartje|taarten|tompouce|carre|vlaai|vlaaitje|beignets|croissants?|fruitbowls|bodems?|rolletjes|varkenshaas|mayonaise)$/;
// A line's name that the folders write otherwise (the app counts Boter and Roomboter as one).
const FOLDER_NAMES = { "wc papier": "toiletpapier", heksenkaas: "heks nkaas", roomboter: "boter" };
// Short words that decide what a line is ("Vitamine c" is no vitamin D).
const TELLING = new Set(["wc", "hg", "c"]);
// Fresh fruit, as a line on its own: the name rules leave it out, for it
// names the flavour of so many drinks ("Slimpie sinaasappel").
const FRUIT = /^(?:appels?|peer|peren|stoofpeertjes|banaan|bananen|mango|ananas|meloen|druiven|mandarijn(?:en)?|sinaasappel(?:s|en)?|aardbeien|blauwe bessen|citroenen|perziken|kiwi|kokosnoot|chili|noodles)$/;
// Words after the thing that only say more about it.
const DETAIL = new Set(("naturel vers verse gesneden grofgesneden gebroken gewassen gerookt gerookte gegrild geraspt gemalen gedroogd gekruid gezouten ongezouten "
  + "jong jonge belegen oud oude extra mild pittig wit witte rood rode groen groene geel gele bruin bruine volkoren biologisch bio vastkokend kruimig vastkokende kruimige "
  + "voorgekookt ready to eat geblancheerd griekse puglia supreme medaillons gieser wildeman melange melanges mix kerstmix culinair origineel original classic classico superieur royaal luxe mini groot grote klein kleine heel hele half halve xl xxl ultra soft "
  + "stuk stuks stukken stukjes plak plakken plakjes blokjes reepjes schijfjes partjes filet filets kilostukken varianten vet "
  + "multipak voordeelverpakking grootverpakking maxi pack pak pakken bak bakje doos net zak pot blik gram gr kilo kg liter ml cl stijl keuken").split(" "));
// Things named by their flavours first: "truffel, kerrie of sriracha mayonaise" sells no curry.
const FLAVOURED = /(?:mayonaise|saus|sausen|sauzen|brood|boter|azijn|olie|carre|carres|rollade)$/;
// Another product by one word in front: only for a line that asks for it.
const IMITATION = /^(?:vega|vegan|vegetarische?|plantaardige?)$/;
const ASKED_FOR = /^(?:vega|vegan|vegetarische?|plantaardige?|led|vochtig|zoete)$/;

const isDetail = (w) => /\d/.test(w) || w.length < 2 || DETAIL.has(w);
const abouts = new WeakMap();

/** What an offer's name is about, { parts: [{ words, stem, kinds, flavour }], key }, worked out once. */
function aboutOf(offer) {
  let about = abouts.get(offer);
  if (about) return about;
  const name = String(offer.name ?? "").replace(/\([^)]*\)/g, " ").replace(/(\p{L}{3})\/(?=\p{L}{3})/gu, "$1- of ").replace(/\*/g, " ")
    .replace(/\smet \p{L}*smaak\b/giu, "").replace(CUT, "");
  // "En croûte" is no list; a store's own name says nothing ("PLUS Appel & custard carré").
  const parts = name.replace(/\sen cro[uû]te\b/i, "").split(SPLIT)
    .map((text) => ({ text, words: words(nameKey(text)).filter((w) => w.length > 1 && !isStoreName(w)), stem: null, kinds: new Set(), flavour: false }))
    .filter((p) => p.words.length);
  // AH's bonus gives the main category only: "Diepvries" says where it lies, not
  // what it is, "Borrel, chips, snacks" holds cheese and nuts too, and
  // "Maaltijden, salades" fresh pasta (there the name goes first).
  const category = /^(?:diepvries|borrel, chips, snacks)$/i.test(offer.category ?? "") ? null : kindFromCategory(offer.category);
  const mixed = /^maaltijden, salades$/i.test(offer.category ?? "");
  const last = parts.at(-1);
  let before = null;
  for (const p of parts) {
    // "Kip- of visovenschotels": a part ending in a hyphen shares the last part's end.
    if (p !== last && /-\s*$/.test(p.text)) p.stem = p.words.at(-1);
    const own = kindFromName(p.stem ? `${p.text.replace(/-\s*$/, "")}${last.words.at(-1)}` : p.text);
    for (const k of [own, mixed && own ? null : category, before]) if (k) p.kinds.add(k);
    // What follows a snack, a dish or a remedy is its flavours: "popcorn chili, karamel of speculaas".
    if (own && own !== "ingredient" && own !== "drink") before = own;
  }
  if (parts.length > 1 && last.words.length > 1) {
    const lastKind = kindFromName(last.text);
    const flavours = FLAVOURED.test(last.words.at(-1));
    for (const p of parts.slice(0, -1)) {
      if (p.words.length > 1) continue;
      if (lastKind && lastKind !== "ingredient") p.kinds.add(lastKind);
      if (flavours && !p.stem) p.flavour = true;
    }
  }
  // "Rosbief naturel of peper": after "naturel" come its flavours.
  const plain = parts.findIndex((p) => p.words.length > 1 && p.words.at(-1) === "naturel");
  if (plain >= 0) for (const p of parts.slice(plain + 1)) p.flavour = true;
  abouts.set(offer, (about = { parts, key: nameKey(`${offer.brand ?? ""} ${offer.name}`) }));
  return about;
}

/** The words of a line that say what it is: before "in", "met" ("Tonijn in olie"), without trailing details ("Gember gemalen"). */
function headOfLine(lw) {
  const cut = lw.findIndex((w, i) => i > 0 && /^(?:met|in|op|uit|voor)$/.test(w));
  const own = cut > 0 ? lw.slice(0, cut) : [...lw];
  while (own.length > 1 && isDetail(own.at(-1))) own.pop();
  return own;
}

/** Do these kinds (of the line's name and of its item) go with an offer's kinds? Unknown fits. */
function kindsFit(mine, theirs) {
  const known = mine.filter(Boolean);
  return !known.length || [...theirs].every((t) => known.some((k) => kindFits(k, t)));
}

/** Is the offer this line's product, or a kind of it? See offerMatches(). */
function offerIs(lineKey, lw, offer, kind) {
  const { parts, key } = aboutOf(offer);
  if (NOT_GROCERIES.test(key)) return false;
  const own = headOfLine(lw);
  const head = own.at(-1);
  // A line that is such a brand itself ("Zwarte kip") says no kind.
  const nameKind = FRUIT.test(lineKey) ? "ingredient" : lineKey.search(MISLEADING) >= 0 ? null : kindFromName(lineKey);
  const kinds = [nameKind, kind];
  // A food named before another word is what that is made of ("kaas
  // croissants"); a shampoo, a drink or chips before one is a variety of it.
  const lastOnly = nameKind === "ingredient" && !/chips$/.test(head) && !lw.some((w) => IMITATION.test(w));
  const prepared = lastOnly && key.match(PREPARED)?.[0];
  if (prepared && !lineKey.includes(prepared)) return false;
  if (lw.some((w) => TELLING.has(w) && !wordsOf(offer).includes(w))) return false;
  const misleading = (key.match(MISLEADING) ?? []).filter((b) => !lineKey.includes(b)).join(" ").split(" ");
  // "Koffie siroop" is "koffiesiroop".
  const joined = own.join("");
  const is = (w, o) => (o === joined || isKindOf(w, o)) && !misleading.includes(o);
  const end = parts.at(-1)?.words.at(-1);
  if (!wordsOf(offer).some((o) => is(head, o)) && !parts.some((p) => p.stem && elidedKindOf(head, p.stem, end))) return false;
  return parts.some((p) => {
    if (p.flavour || !kindsFit(kinds, p.kinds)) return false;
    if (p.words.some((w) => ASKED_FOR.test(w) && !lw.includes(w))) return false;
    if (p.words.some((o) => OTHER_THING.test(o) && !own.some((w) => is(w, o)))) return false;
    if (p.stem) return own.some((w) => elidedKindOf(w, p.stem, end));
    return p.words.some((o, i) => own.some((w) => is(w, o)) && (!lastOnly || p.words.slice(i + 1).every(isDetail)));
  });
}

/**
 * Is the offer about this list line (a nameKey)? Each word of the line of
 * three letters or more must be a word of the offer, or the start or end of
 * one (wordNames; a one-word line shorter than that a whole word), and the
 * offer must BE that thing: the line's word is what the offer's name is
 * about, not what it is filled, flavoured or branded with, and its kind
 * (public/shared/product-kinds.js) goes with the line's. `kind`: the kind of
 * the line's item where the caller knows it (itemKind), next to what the
 * line's name says. `loose`: the words alone, every compound: hiding private
 * names (worker/privacy.js) must rather hide too much.
 */
export function offerMatches(lineKey, offer, { loose = false, kind = null } = {}) {
  return [lineKey, FOLDER_NAMES[lineKey]].filter(Boolean).some((key) => {
    const lw = words(key);
    return wordsMatch(lw, offer, loose) && (loose || offerIs(key, lw, offer, kind));
  });
}

/** Is every word of a line in the offer, whole or as the start or end of a word? */
function wordsMatch(lw, offer, loose) {
  const ow = wordsOf(offer);
  if (lw.length === 1 && lw[0].length < 3) return ow.includes(lw[0]);
  const long = lw.filter((w) => w.length >= 3);
  if (!long.length) return false;
  return long.every((w) => ow.some((o) => wordNames(w, o, loose)));
}

/** Does the offer's word `o` name the line's word `w` (three letters or more)? */
function wordNames(w, o, loose = false) {
  if (o === w) return true;
  if (!o.startsWith(w) && !(w.length >= 4 && o.endsWith(w))) return false;
  return loose || sameCompound(w, o);
}

/**
 * A test "could any of these names have this offer" for thousands of offers
 * at once, by the words alone: never narrower than offerMatches(), so a deal
 * rule's own words and the brand groups of deals.js keep their offers; what
 * is shown is decided by offerMatches(). The worker keeps only offers
 * that something the household buys or cooks could match: the folders are
 * mostly clothes, toys and tools, and every stored row costs every phone.
 * names: item names and recipe ingredient names.
 */
export function relevanceTest(names) {
  const byFirst = new Map();
  const short = new Set();
  for (const name of names) {
    if (!name || isGeneric(name)) continue;
    for (const key of new Set([nameKey(name), canonicalName(name).key, FOLDER_NAMES[nameKey(name)] ?? ""])) {
      const lw = words(key);
      if (lw.length === 1 && lw[0].length < 3) {
        short.add(lw[0]);
        continue;
      }
      const long = lw.filter((w) => w.length >= 3);
      if (!long.length) continue;
      if (!byFirst.has(long[0])) byFirst.set(long[0], []);
      byFirst.get(long[0]).push(long);
    }
  }
  return (offer) => {
    const ow = wordsOf(offer);
    if (ow.some((o) => short.has(o))) return true;
    // Every piece a line word may be: the word, its starts (3+), its ends (4+).
    const parts = new Set();
    for (const o of ow) {
      for (let i = 3; i <= o.length; i++) if (wordNames(o.slice(0, i), o)) parts.add(o.slice(0, i));
      for (let i = 0; i <= o.length - 4; i++) if (wordNames(o.slice(i), o)) parts.add(o.slice(i));
      parts.add(o);
    }
    for (const p of parts) {
      for (const long of byFirst.get(p) ?? []) if (long.every((w) => parts.has(w))) return true;
    }
    return false;
  };
}

/**
 * The current offers for one list line, best first: an offer named exactly
 * like the line, then the one that ends soonest. `current` comes from
 * currentOffers(), once per render; kind: the line's item's (itemKind), if known.
 */
export function offersFor(title, current, kind = null) {
  if (!title || isGeneric(title)) return [];
  const keys = [...new Set([nameKey(title), canonicalName(title).key])].filter(Boolean);
  const exact = (o) => (keys.includes(nameKey(o.name)) ? 0 : 1);
  return current
    .filter((o) => keys.some((k) => offerMatches(k, o, { kind })))
    .sort((a, b) => exact(a) - exact(b) || a.valid_until.localeCompare(b.valid_until) || a.store.localeCompare(b.store));
}

/**
 * A product's name with its brand once: the AH import keeps the brand in the
 * name ("Crispy's Hamka's original" of brand "Crispy's"), so "Crispy's Crispy's …" is never shown.
 */
export function brandedName(p) {
  if (!p?.name) return p?.brand ?? "";
  if (!p.brand || nameKey(p.name).startsWith(`${nameKey(p.brand)} `) || nameKey(p.name) === nameKey(p.brand)) return p.name;
  return `${p.brand} ${p.name}`;
}

/** The words an offer must have to be about this product: brand and name. */
export const productOfferName = (p) => [p?.brand, p?.name].filter(Boolean).join(" ");

/**
 * Is the offer about this very product (28-10-2026: his product in
 * the folder, not just anything called "chips")? Every word of brand and name
 * must be in the offer (offerMatches), and a product of one store (a store
 * brand like "AH" or "Dirk", or one without a brand bought there) only counts
 * in that store's folder. Doritos last bought at Dirk is still Doritos at AH.
 */
export function productOfferMatches(product, offer, options) {
  if (!product?.name || !offer) return false;
  // A real brand is sold everywhere: its `store` is only where it was last
  // bought. A store brand, or a product without a brand, is that store's own.
  // A store_only product ("alleen bij deze winkel") is that store's too.
  const storeBrand = isStoreName(product.brand);
  const shop = product.store_only && product.store ? product.store
    : storeBrand ? canonicalStore(product.brand) : product.brand ? "" : product.store;
  if (shop && !sameStore(shop, offer.store)) return false;
  // Dirk's folder calls its own chips "Tortilla chips": the store check above
  // stands in for a store brand's name.
  if (options?.loose || storeBrand || !product.brand) {
    return offerMatches(nameKey(storeBrand ? product.name : productOfferName(product)), offer, { kind: productKind(product), ...options });
  }
  // With the brand and every word in the offer the kind is sure enough, but a
  // word of its own must be there as such: "Melkunie Pap" is no Melkunie Melk.
  if (!wordsMatch(words(nameKey(productOfferName(product))), offer, false)) return false;
  const brand = words(nameKey(product.brand));
  const own = words(nameKey(product.name)).filter((w) => !brand.includes(w) && w.length >= 3);
  return !own.length || own.some((w) => wordsOf(offer).some((o) => !brand.includes(o) && isKindOf(w, o)));
}

/**
 * The offers for one list line: `mine` match the resolved preferred product
 * ("jouw product in de aanbieding"), `named` only the line's name (shown more
 * quietly). With a store chosen, only that store's folder counts; for a
 * store_only product only its own store's folder, whatever store is chosen.
 * kind: the kind of the line's item (itemKind), if known.
 */
export function lineOffers(title, product, current, store = null, kind = null) {
  const shop = product?.store_only && product.store ? product.store : store;
  const here = shop ? current.filter((o) => sameStore(o.store, shop)) : current;
  const mine = product
    ? here.filter((o) => productOfferMatches(product, o)).sort((a, b) => a.valid_until.localeCompare(b.valid_until) || a.store.localeCompare(b.store))
    : [];
  const taken = new Set(mine);
  return { mine, named: offersFor(title, here, kind).filter((o) => !taken.has(o)) };
}
