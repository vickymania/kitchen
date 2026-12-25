// tools/build_site.mjs: what the live site serves is public/ without its
// comments, file for file, with the same exports. Skipped where wrangler (and
// its esbuild) is not installed; a deploy cannot run there either.
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildSite, filesUnder, findEsbuild, htmlWithoutComments, SOURCE } from "../tools/build_site.mjs";

const esbuild = findEsbuild();
const skip = esbuild ? false : "no esbuild (comes with wrangler)";
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "kitchen-site-"));

test("build: the same files as public/, data and pictures byte for byte, scripts with the same exports", { skip }, async () => {
  const dir = temp();
  try {
    const out = path.join(dir, "site");
    const built = await buildSite({ out, esbuild });
    assert.deepEqual(filesUnder(out), filesUnder(SOURCE));
    assert.ok(built.after < built.before);
    fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
    for (const f of built.files) {
      const [a, b] = [SOURCE, out].map((d) => path.join(d, f));
      if (/\.(json|webmanifest|png|woff2)$/.test(f)) assert.ok(fs.readFileSync(a).equals(fs.readFileSync(b)), f);
      if (!f.startsWith("shared/")) continue;
      const [was, is] = await Promise.all([a, b].map((p) => import(pathToFileURL(p).href)));
      assert.deepEqual(Object.keys(is), Object.keys(was), f);
    }
    const sw = fs.readFileSync(path.join(out, "sw.js"), "utf8");
    assert.equal(sw.split("__BUILD_ID__").length, 2, "worker/index.js puts the build id in one place");
    const shell = (s) => [...s.matchAll(/"(\/[^"]*)"(?=[,\]])/g)].map((m) => m[1]);
    assert.ok(shell(sw).length > 50);
    assert.deepEqual(shell(sw), shell(fs.readFileSync(path.join(SOURCE, "sw.js"), "utf8")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("build: comments go wherever they are, text that looks like one stays", { skip }, async () => {
  const dir = temp();
  try {
    const src = path.join(dir, "src"), out = path.join(dir, "out");
    fs.mkdirSync(src);
    fs.writeFileSync(path.join(src, "a.js"), [
      "// note1", "/*! note2 @license */", "export const list = [", "  // note3", '  "https://x.example/*kept*/", /* note4 */', "];",
      "export function shown(/* note5 */ value) { return `// kept ${ /* note6 */ value}`; }", "export const re = /\\/\\/kept/; // note7",
    ].join("\n"));
    fs.writeFileSync(path.join(src, "a.css"), '/* note8 */ .a { color: red; /* note9 */ content: "/* kept */"; }');
    fs.writeFileSync(path.join(src, "a.html"), '<!doctype html><!-- note10 --><p title="<!-- kept -->">1 < 2<!-- note11\n> --></p><script src="/a.js"></script>');
    await buildSite({ src, out, esbuild });
    const all = filesUnder(out).map((f) => fs.readFileSync(path.join(out, f), "utf8")).join("\n");
    assert.doesNotMatch(all, /note\d/);
    assert.equal(all.match(/kept/g).length, 5);

    fs.writeFileSync(path.join(src, "b.map"), "{}");
    await assert.rejects(buildSite({ src, out, esbuild }), /b\.map: unknown file type/);
    assert.ok(!fs.existsSync(out), "no half site stays behind");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("build: a page with an inline script or an open comment is refused", () => {
  assert.throws(() => htmlWithoutComments("<script>// x\n</script>"), /inline <script>/);
  assert.throws(() => htmlWithoutComments("<p>a<!-- b"), /never closed/);
});
