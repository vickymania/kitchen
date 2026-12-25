// A second tap on a save button while the first save still runs (a slow phone)
// stored the receipt twice and booked every line twice. The real screens run
// here against a page just big enough for them.
import "./never-suggest.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

class FakeNode {
  constructor(tag = "") {
    this.tag = tag;
    this.attrs = {};
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.value = "";
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  append(...c) { this.children.push(...c); }
  replaceChildren(...c) { this.children = c; }
  all() { return [this, ...this.children.flatMap((c) => c.all?.() ?? [])]; }
  querySelector() { return this.all().find((n) => n.attrs.type === "submit") ?? null; }
}
const session = new Map();
globalThis.Node = FakeNode;
globalThis.document = {
  body: Object.assign(new FakeNode("body"), { dataset: {} }),
  createElementNS: (_ns, tag) => new FakeNode(tag),
  createTextNode: () => new FakeNode("#text"),
  getElementById: () => new FakeNode("div"),
  addEventListener() {},
};
globalThis.sessionStorage = {
  getItem: (k) => session.get(k) ?? null,
  setItem: (k, v) => session.set(k, v),
  removeItem: (k) => session.delete(k),
};
globalThis.location = { hash: "" };

const store = await import("../public/app/store.js");
const { mountReceipt } = await import("../public/app/receipt.js");
const { mountPantry } = await import("../public/app/pantry.js");

const DRAFT_KEY = "kitchen-receipt-draft";
const line = (key, name) => ({ key, kind: "product", name, item: name, brand: "", size: "", qty: 1, price_cents: 199 });
const draftOf = (lines) => ({ store: "Testwinkel", bought_on: "2026-12-20", total_cents: null, lines });
const live = (kind) => Object.values(store.getView()[kind]).filter((r) => !r.deleted_at);

function screen(mount) {
  const root = new FakeNode("main");
  mount(root);
  const form = root.all().find((n) => n.tag === "form");
  const button = form.querySelector();
  const submit = () => form.listeners.submit({ preventDefault() {}, currentTarget: form });
  return { form, button, submit };
}

test("receipt: two taps on save store one receipt and book each line once", async () => {
  await store.forget();
  session.set(DRAFT_KEY, JSON.stringify(draftOf([line("a", "Appels"), line("b", "Bananen")])));
  const { button, submit } = screen(mountReceipt);
  const first = submit();
  const offWhileSaving = button.disabled;
  await Promise.all([first, submit()]);
  assert.equal(live("receipts").length, 1);
  assert.equal(live("purchases").length, 2);
  assert.equal(live("pantry").length, 2);
  assert.equal(offWhileSaving, true);
  assert.equal(button.disabled, true, "saved: the screen is left, no third save");
});

test("receipt: saving again after a save that stopped half-way books nothing twice", async () => {
  await store.forget();
  // The second line names no item: only its own purchase.add is refused, after
  // the receipt and the first line were stored.
  session.set(DRAFT_KEY, JSON.stringify(draftOf([line("a", "Appels"), { ...line("b", "Bananen"), item: "??" }])));
  const first = screen(mountReceipt);
  await first.submit();
  assert.equal(first.button.disabled, false, "failed: he can try again");
  assert.equal(live("receipts").length, 1);
  assert.equal(live("purchases").length, 1);
  const kept = JSON.parse(session.get(DRAFT_KEY));
  assert.ok(kept.receipt_id && kept.lines.every((l) => l.ids.purchase));
  // The same draft again, the bad line corrected (also after a reload).
  kept.lines[1].item = "Bananen";
  session.set(DRAFT_KEY, JSON.stringify(kept));
  await screen(mountReceipt).submit();
  assert.equal(live("receipts").length, 1);
  assert.equal(live("purchases").length, 2);
  assert.equal(live("pantry").length, 2);
});

test("receipt: a replay of a saved draft adds nothing", async () => {
  await store.forget();
  session.set(DRAFT_KEY, JSON.stringify(draftOf([line("a", "Appels")])));
  await screen(mountReceipt).submit();
  const [purchase] = live("purchases");
  const [receipt] = live("receipts");
  const draft = draftOf([{ ...line("a", "Appels"), ids: { purchase: purchase.id, item: purchase.item_id, product: purchase.product_id } }]);
  session.set(DRAFT_KEY, JSON.stringify({ ...draft, receipt_id: receipt.id }));
  await screen(mountReceipt).submit();
  assert.equal(live("receipts").length, 1);
  assert.equal(live("purchases").length, 1);
  assert.equal(live("pantry").length, 1);
});

test("pantry: two taps on add make one row", async () => {
  await store.forget();
  const { form, button, submit } = screen(mountPantry);
  form.all().find((n) => n.tag === "input").value = "Appels";
  await Promise.all([submit(), submit()]);
  assert.equal(live("pantry").length, 1);
  assert.equal(button.disabled, false, "the next thing can be added");
});
