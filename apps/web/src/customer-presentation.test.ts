
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DemoControls } from "./components/DemoMode";
import { maskedAccount } from "./format";
import { demoText, t } from "./strings";

const info = { simulator: true, model: "claude", confirmation: "demo-button" };
const render = (extra = {}) => renderToStaticMarkup(createElement(DemoControls, { info, onSelect: () => {}, ...extra }));

test("funding display hides all but the final four digits", () => {
  assert.equal(maskedAccount("510000******4242"), "•••• 4242");
  assert.equal(maskedAccount("•••• 4242"), "•••• 4242");
  assert.equal(maskedAccount("missing"), "••••");
  assert.equal(maskedAccount("42"), "••••");
});

test("demo strip starts collapsed, labels simulated funds, and makes no model-provider claim", () => {
  const html = render();
  assert.match(html, /დემო რეჟიმი/);
  assert.match(html, /რეალური თანხა არ ჩამოიჭრება/);
  assert.match(html, /საერთო დემო პროფილი/);
  assert.match(html, /დემოს პარამეტრები/);
  assert.doesNotMatch(html, /<details[^>]*\sopen(?:[=>\s])/);
  assert.doesNotMatch(html, /Claude|Anthropic|რეალური მოდელი/);
  assert.equal((html.match(/aria-pressed="true"/g) || []).length, 0);
});

test("each confirmed simulator selection has exactly one pressed control and its own effect", () => {
  for (const selected of ["ok", "drop", "drop_no_callback"] as const) {
    const html = render({ selected });
    assert.equal((html.match(/aria-pressed="true"/g) || []).length, 1);
    assert.ok(html.includes(demoText.selected[selected]));
  }
  assert.equal((render({ busy: true }).match(/disabled=""/g) || []).length, 3);
  const failure = render({ error: demoText.failed });
  assert.ok(failure.includes(demoText.failed));
  assert.equal((failure.match(/aria-pressed="true"/g) || []).length, 0);
});

test("unlinking describes stopped agent keys and linking does not grant spending permission", () => {
  assert.equal(t.card.heading, "მიბმული ანგარიში");
  assert.match(t.card.removeWarning, /გასაღები გაჩერდება/);
  assert.match(t.card.saveNote, /ხარჯვის უფლებას არ აძლევს/);
});
