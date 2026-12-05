// MOCK: The following ledger, receipt and confirmation examples are local fixtures.
// Real: The bank API supplies payment state and verifies each passkey assertion.
const colors = [
  ["Paper", "paper", "Reading surface"], ["Ink", "ink", "Text & review"],
  ["Cobalt", "cobalt", "Budget & action"], ["Lime", "lime", "Graphic accent"],
  ["Peach", "peach", "Request panel"], ["Lilac", "lilac", "Category accent"]
];
const rootStyle = getComputedStyle(document.documentElement);
const swatches = document.querySelector("#swatches");
for (const [name, token, role] of colors) {
  const color = rootStyle.getPropertyValue("--q-" + token).trim();
  const item = document.createElement("div");
  item.innerHTML = '<div class="swatch" style="background:' + color + '"></div><div class="colorlabel">' + name + '</div><code>' + color.toUpperCase() + '</code><small>' + role + '</small>';
  swatches.append(item);
}
const statusTokens = [
  ["positive", "გადახდილია"], ["attention", "ელის დასტურს"], ["review", "დასაზუსტებელია"],
  ["negative", "უარყოფილია"], ["neutral", "დარეზერვებულია"]
];
document.querySelector("#status-tokens").innerHTML = statusTokens.map(([tone, label]) =>
  '<div><span class="q-status" lang="ka" data-tone="' + tone + '">' + label + '</span><code>' +
  (tone === "neutral" ? "--q-muted / --q-neutral-bg" : "--q-" + tone + " / --q-" + tone + "-bg") + '</code></div>').join("");
const springs = [
  ["Snappy", "snappy", "Presses, toggles and status chips. Peaks at 107%.", "pebble", "lime"],
  ["Bouncy", "bouncy", "Shapes, tab icons and stamps. Peaks at 125%.", "ticket", "peach"],
  ["Gentle", "gentle", "Dialogs, sheets and new rows. Peaks at 101.5%.", "arch", "lilac"]
];
document.querySelector("#spring-list").innerHTML = springs.map(([name, key, use, shape, color]) => {
  const values = rootStyle.getPropertyValue("--q-spring-" + key).match(/-?\d*\.?\d+/g).map(Number);
  const points = values.map((v, i) => (i / (values.length - 1) * 200).toFixed(1) + "," + (80 - v * 55).toFixed(1)).join(" ");
  return '<article class="spring" style="--curve:var(--q-spring-' + key + ');--dur:var(--q-dur-' + key + ')"><div class="springhead"><h3>' + name +
    '</h3><button class="q-button" data-tone="quiet" data-spring aria-label="Play the ' + key + ' spring">Play</button></div>' +
    '<svg class="curve" viewBox="0 0 200 90" aria-hidden="true"><line x1="0" y1="25" x2="200" y2="25"/><polyline points="' + points + '"/></svg>' +
    '<div class="lane"><i class="q-shape" data-shape="' + shape + '" aria-hidden="true" style="color:var(--q-' + color + ')"></i></div>' +
    '<code>--q-spring-' + key + ' · ' + rootStyle.getPropertyValue("--q-dur-" + key).trim() + '</code><p>' + use + '</p></article>';
}).join("");
const shapes = [
  ["Pebble", "Produce & grocery", "lime"], ["Petal", "Pharmacy", "lilac"],
  ["Ticket", "Receipt & order · payments tab", "peach"], ["Stamp", "Review request · rules tab", "ink"],
  ["Arch", "Onboarding cover · home tab", "cobalt"], ["Ripple", "Payment artwork", "lilac"]
];
for (const [name, role, color] of shapes) {
  const item = document.createElement("article");
  item.className = "shapeitem";
  item.innerHTML = '<div class="shape-thumb"><i aria-hidden="true" class="q-shape" data-shape="' + name.toLowerCase() + '" style="color:var(--q-' + color + ')"></i></div><h3>' + name + '</h3><p>' + role + '</p>';
  document.querySelector("#shape-list").append(item);
}
const states = {
  pending_approval: ["ელის დასტურს", "attention"], reserved: ["დარეზერვებულია", "neutral"],
  submitting: ["იგზავნება", "neutral"], unknown: ["დასაზუსტებელია", "review"],
  held: ["თანხა დაბლოკილია", "neutral"], captured: ["გადახდილია", "positive"],
  released: ["თანხა თავისუფალია", "neutral"], refunded: ["დაბრუნებულია", "positive"],
  declined: ["უარყოფილია", "negative"]
};
function statusLabel(state) {
  const [label, tone] = states[state];
  return '<span class="q-status" lang="ka" data-tone="' + tone + '">' + label + '</span>';
}

const payments = [
  {id:"pay_018", amount:"42.00", state:"unknown", evidence:"სიმულატორის პასუხი დაიკარგა. თანხა კვლავ დარეზერვებულია."},
  {id:"pay_017", amount:"38.00", state:"held", evidence:"სიმულატორმა თანხის ბლოკირება დაადასტურა."},
  {id:"pay_016", amount:"22.00", state:"captured", evidence:"სიმულატორმა თანხის ჩამოჭრა დაადასტურა."}
];
const filter = document.querySelector("#state-filter");
function renderLedger() {
  const visible = payments.filter(p => filter.value === "all" || p.state === filter.value);
  document.querySelector("#ledger").innerHTML = visible.map(p => '<tr><td><button class="entry" data-payment="' + p.id + '">' + p.id + '</button></td><td>' + statusLabel(p.state) + '</td><td>' + p.amount + '&nbsp;₾</td></tr>').join("");
  document.querySelector("#empty").hidden = visible.length > 0;
}
filter.addEventListener("change", renderLedger);
renderLedger();
const form = document.querySelector("#cap-form");
const cap = document.querySelector("#cap");
const message = document.querySelector("#cap-msg");
form.addEventListener("submit", event => {
  event.preventDefault();
  const matched = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(cap.value.trim());
  const tetri = matched ? Number(matched[1]) * 100 + Number((matched[2] || "").padEnd(2,"0")) : 0;
  const valid = tetri > 0 && tetri <= 18000;
  cap.setAttribute("aria-invalid", String(!valid));
  message.className = valid ? "q-hint" : "q-error";
  message.textContent = valid ? "მონახაზი შემოწმებულია." : "შეიყვანე თანხა მითითებულ დიაპაზონში.";
  if (!valid) cap.focus();
});
cap.addEventListener("input", () => { cap.removeAttribute("aria-invalid"); message.textContent = ""; });
const dialog = document.querySelector("dialog");
const dialogBody = document.querySelector("#dialog-content");
let opener;
function openDialog(title, content, trigger) {
  document.querySelector("#dialog-title").textContent = title;
  dialogBody.innerHTML = content;
  dialog.lang = "ka";
  if (!dialog.open) { opener = trigger; dialog.showModal(); }
}
dialog.addEventListener("close", () => { opener?.focus(); });
document.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.hasAttribute("data-close")) { dialog.close(); return; }
  if (button.hasAttribute("data-spring")) { // replay from the start every time
    const card = button.closest(".spring"), dot = card.querySelector(".q-shape");
    dot.style.transition = "none"; card.classList.remove("played"); void dot.offsetWidth;
    dot.style.transition = ""; card.classList.add("played"); return;
  }
  if (button.dataset.payment) {
    const p = payments.find(p => p.id === button.dataset.payment);
    openDialog(p.id, '<p>' + statusLabel(p.state) + '</p><div class="price q-money">' + p.amount + ' <small>₾</small></div><p>' + p.evidence + '</p>',button);
    return;
  }
  switch (button.dataset.preview) {
    case "approval":
      openDialog("უბნის ბაზარი",'<div class="price q-money">72 <small>₾</small></div><dl><div><dt>კატეგორია</dt><dd>სურსათი</dd></div><div><dt>შეკვეთის ლიმიტი</dt><dd>60 ₾</dd></div><div><dt>გადაჭარბება</dt><dd>12 ₾</dd></div></dl><p>დასტური მხოლოდ ამ კალათაზე ვრცელდება.</p><button class="q-button" data-tone="action" data-preview="approved">დადასტურება · დემო</button><button class="q-button" data-tone="quiet" data-preview="declined">უარყოფა</button>',button);
      break;
    case "approved":
    case "declined":
      openDialog("დემო გადაწყვეტილება",statusLabel(button.dataset.preview === "approved" ? "held" : "declined") + '<p>უბნის ბაზარი · 72 ₾</p><button class="q-button" data-close>დახურვა</button>');
      break;
    case "receipt":
      openDialog("ქვითარი · დემო",'<p>' + statusLabel("captured") + '</p><div class="price q-money">22.00 <small>₾</small></div><dl><div><dt>მაღაზია</dt><dd>უბნის აფთიაქი</dd></div><div><dt>გადახდა</dt><dd>pay_016</dd></div><div><dt>ქსელში დალუქვა</dt><dd>მოლოდინშია</dd></div></dl>',button);
      break;
  }
});

