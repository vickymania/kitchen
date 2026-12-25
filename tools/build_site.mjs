// The files the live site serves: a copy of public/ in dist/site without any
// comment. Everything there goes to anyone, paired or not, and the comments
// in the source say who asked for what and why.
//
//     node tools/build_site.mjs     build dist/site (tools/deploy.mjs does this)
//
// One file in, one file out: no bundling, no renamed identifiers, the same
// paths and exports, so public/sw.js's SHELL and every import stay right.
// Scripts and styles go through esbuild, the parser that comes with wrangler
// (it drops the comments and cannot mistake a string for one);
// pages through htmlWithoutComments; data, fonts and pictures are copied. A
// file type this list does not know stops the build. `wrangler dev --env dev`
// serves public/ itself and needs no build (wrangler.jsonc).
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SOURCE = path.join(ROOT, "public");
export const SITE = path.join(ROOT, "dist", "site");

const LOADERS = { ".js": "js", ".css": "css" };
const COPIED = new Set([".json", ".webmanifest", ".woff2", ".png"]);

/** esbuild from a local install, else the copy inside the wrangler on the PATH; null when there is none. */
export function findEsbuild(root = ROOT) {
  const near = [path.join(root, "package.json"), path.join(root, "node_modules", "wrangler", "package.json")];
  for (const dir of (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter).filter(Boolean)) {
    // npm's global folder on Windows, on Linux and macOS, and a node_modules/.bin.
    for (const up of ["node_modules", "../lib/node_modules", ".."]) near.push(path.resolve(dir, up, "wrangler", "package.json"));
  }
  for (const file of near) {
    if (!fs.existsSync(file)) continue;
    try { return createRequire(file)("esbuild"); } catch { /* not this one */ }
  }
  return null;
}

/** Every file under a folder, as sorted relative paths with "/". */
export function filesUnder(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replace(/\\/g, "/")).sort();
}

/**
 * A page without its comments. A tag is read as a whole, so "<!--" inside a
 * quoted attribute stays. The pages hold no inline script or style (the CSP
 * refuses them); one that does is refused here, its comments are not HTML's.
 */
export function htmlWithoutComments(html, name = "page") {
  let out = "";
  for (let i = 0; i < html.length;) {
    if (html.startsWith("<!--", i)) {
      const end = html.indexOf("-->", i + 4);
      if (end < 0) throw new Error(`${name}: a comment is never closed`);
      i = end + 3;
      continue;
    }
    const tag = html.slice(i).match(/^<[!/]?[a-z](?:"[^"]*"|'[^']*'|[^>"'])*>/i)?.[0];
    if (!tag) { out += html[i++]; continue; }
    out += tag;
    i += tag.length;
    const raw = tag.match(/^<(script|style|textarea|title)\b/i)?.[1].toLowerCase();
    if (!raw) continue;
    const end = html.toLowerCase().indexOf(`</${raw}`, i);
    if (end < 0) throw new Error(`${name}: <${raw}> is never closed`);
    const text = html.slice(i, end);
    if ((raw === "script" || raw === "style") && text.trim()) throw new Error(`${name}: inline <${raw}>, move it to a file`);
    out += text;
    i = end;
  }
  return out;
}

/**
 * A script or style without its comments. The first pass drops them all (only
 * the whitespace minify does), the second puts the line breaks back, for
 * readable stack traces and scan hits. Never esbuild's lineLimit: it breaks
 * lines inside strings, where the scan would miss a word. The printer then
 * writes its own "@__PURE__" marks; the first pass left none, so they go as text.
 */
async function withoutComments(esbuild, source, loader, name) {
  const options = { loader, sourcefile: name, target: "esnext", charset: "utf8", legalComments: "none", ignoreAnnotations: true };
  const bare = (await esbuild.transform(source, { ...options, minifyWhitespace: true })).code;
  if (bare.includes("@__PURE__")) throw new Error(`build_site: ${name}: "@__PURE__" in its text`);
  return (await esbuild.transform(bare, options)).code.replaceAll("/* @__PURE__ */ ", "");
}

/** Build `out` from `src`; the folder is made anew. Returns { files, before, after } (sizes in bytes). */
export async function buildSite({ src = SOURCE, out = SITE, esbuild = findEsbuild() } = {}) {
  if (!esbuild) throw new Error("build_site: no esbuild found; it comes with wrangler (npm install -g wrangler)");
  const files = filesUnder(src);
  let before = 0, after = 0;
  fs.rmSync(out, { recursive: true, force: true });
  try {
    await Promise.all(files.map(async (f) => {
      const source = fs.readFileSync(path.join(src, f));
      const ext = path.extname(f);
      let body;
      if (LOADERS[ext]) {
        body = Buffer.from(await withoutComments(esbuild, source.toString("utf8"), LOADERS[ext], f));
      } else if (ext === ".html") body = Buffer.from(htmlWithoutComments(source.toString("utf8"), f));
      else if (COPIED.has(ext)) body = source;
      else throw new Error(`build_site: ${f}: unknown file type, say in tools/build_site.mjs how to build it`);
      fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true });
      fs.writeFileSync(path.join(out, f), body);
      before += source.length;
      after += body.length;
    }));
  } catch (e) {
    // Half a site must not be there for a wrangler deploy by hand.
    fs.rmSync(out, { recursive: true, force: true });
    throw e;
  }
  return { files, before, after };
}

export const buildSummary = (b) => `Site built: ${b.files.length} files, ${(b.before / 1024).toFixed(0)} KB -> ${(b.after / 1024).toFixed(0)} KB, no comments.`;

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  buildSite().then((b) => console.log(buildSummary(b))).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
