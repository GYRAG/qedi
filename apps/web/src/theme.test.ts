import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { FOLDS, PAPERS, paperAt, ringFaces } from "./ring";
import { resolveTheme, THEME_COLOR, THEME_KEY, type Theme } from "./theme";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("a stored choice wins over the system; without one the system decides", () => {
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme(null, true), "dark");
  assert.equal(resolveTheme(null, false), "light");
  assert.equal(resolveTheme("sepia", true), "dark");
  assert.equal(resolveTheme("", false), "light");
});

/** Runs index.html's inline theme script against a stored value, a system preference and a path. */
function firstFrame(stored: string | null, systemDark: boolean, pathname = "/") {
  const html = read("../index.html");
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
  assert.ok(script, "index.html has an inline theme script");
  const meta = { content: "#f8f8f3", setAttribute(_: string, v: string) { this.content = v; } };
  const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
  const reads: string[] = [];
  runInNewContext(script, {
    location: { pathname },
    localStorage: { getItem: (key: string) => (reads.push(key), stored) },
    matchMedia: (query: string) => ({ matches: query === "(prefers-color-scheme: dark)" && systemDark }),
    document: { documentElement: root, querySelector: () => meta },
  });
  return { theme: root.dataset.theme, scheme: root.style.colorScheme, chrome: meta.content, reads };
}

test("the first frame picks the same theme as the app, from the same key and chrome colour", () => {
  for (const stored of [null, "light", "dark", "garbage"]) {
    for (const systemDark of [false, true]) {
      const expected: Theme = resolveTheme(stored, systemDark);
      const frame = firstFrame(stored, systemDark);
      assert.equal(frame.theme, expected, `stored ${stored}, system dark ${systemDark}`);
      assert.equal(frame.scheme, expected);
      assert.equal(frame.chrome, THEME_COLOR[expected]);
      assert.deepEqual(frame.reads, [THEME_KEY]);
    }
  }
});

test("the bank console stays light: the first-frame script leaves it alone", () => {
  assert.equal(firstFrame("dark", true, "/console").theme, undefined);
  assert.equal(firstFrame("dark", true, "/console/").theme, undefined);
});

test("the page colour is one value in the design system, the first-frame style and the browser chrome", () => {
  const system = read("../../../docs/design-system/qedi-system.css");
  const html = read("../index.html");
  const paper = (block: RegExp) => /--q-paper:\s*(#[0-9a-f]{6})/i.exec(block.exec(system)?.[0] ?? "")?.[1];
  assert.equal(paper(/:root, \.q-light, \.q-payment-banner \{[^}]*\}/), THEME_COLOR.light);
  assert.equal(paper(/:root\[data-theme="dark"\] \{[^}]*\}/), THEME_COLOR.dark);
  assert.match(html, new RegExp(`html \\{ background: ${THEME_COLOR.light}; \\}`));
  assert.match(html, new RegExp(`html\\[data-theme="dark"\\] \\{ background: ${THEME_COLOR.dark};`));
});

test("every semantic colour the light theme sets, the dark theme sets too", () => {
  const system = read("../../../docs/design-system/qedi-system.css");
  const names = (block: RegExp) => new Set(block.exec(system)?.[0].match(/--q-[a-z-]+(?=:)/g) ?? []);
  const light = names(/:root, \.q-light, \.q-payment-banner \{[^}]*\}/);
  const dark = names(/:root\[data-theme="dark"\] \{[^}]*\}/);
  // The ring's papers stay the same in both themes; everything else has a dark value.
  const shared = new Set(["--q-lime", "--q-peach", "--q-lilac", "--q-on-fill"]);
  const missing = [...light].filter((name) => !dark.has(name) && !shared.has(name));
  assert.deepEqual(missing, []);
});

test("the ring goes peach, lime, lilac round its folds, and a piece is a run of them", () => {
  assert.deepEqual(paperAt(0), PAPERS.peach);
  assert.deepEqual(paperAt(60), PAPERS.lime);
  assert.deepEqual(paperAt(130), PAPERS.lilac);
  assert.deepEqual(paperAt(FOLDS), PAPERS.peach);
  const whole = ringFaces();
  const piece = ringFaces({ from: 10, to: 40 });
  assert.ok(piece.length > 0 && piece.length < whole.length / 3);
  for (const faces of [whole, piece]) {
    for (let i = 1; i < faces.length; i++) assert.ok(faces[i - 1]!.z <= faces[i]!.z, "drawn back to front");
    for (const face of faces) for (const c of face.rgb) assert.ok(Number.isInteger(c) && c >= 0 && c <= 255);
  }
  const lime = ringFaces({ from: 10, to: 40, color: PAPERS.lime });
  assert.ok(lime.every((f) => f.rgb[1] >= f.rgb[0] && f.rgb[1] >= f.rgb[2]), "one paper for the whole piece");
});
