// Line icons, 24×24, drawn with a 1.7 stroke like the design system's (docs/design-system).
// The payment-state icons are the ones docs/design-system/qedi-payments.js pairs with each state.

export const ICONS = {
  // payment states
  clock: "M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  lock: "M6 10h12v10H6z M8 10V7a4 4 0 0 1 8 0v3",
  send: "m3 11 17-7-5 17-4-8-8-2z M11 13l9-9",
  search: "M16 16l5 5 M18 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
  pause: "M8 5v14 M16 5v14",
  check: "m4 12 5 5L20 6",
  unlock: "M6 10h12v10H6z M8 10V7a4 4 0 0 1 7.6-1.7",
  return: "m8 4-5 5 5 5 M4 9h10a5 5 0 1 1 0 10h-3",
  stop: "M5 5h14v14H5z M9 12h6",
  cross: "m6 6 12 12m0-12L6 18",
  // navigation and objects
  arrow: "M5 12h14m-6-6 6 6-6 6",
  chev: "m9 6 6 6-6 6",
  bag: "M5 8h14l1 13H4L5 8Zm3 1V7a4 4 0 0 1 8 0v2",
  leaf: "M4 19C1 8 11 5 20 4c0 10-4 17-14 14m-2 3L15 10",
  plus: "M9 3h6v6h6v6h-6v6H9v-6H3V9h6z",
  home: "m3 10 9-7 9 7v10H3zM9 20v-6h6v6",
  list: "M5 6h14M5 12h14M5 18h10",
  tune: "M3 7h5m4 0h9M3 17h11m4 0h3M9 4v6m6 4v6",
  key: "M7.5 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z M11 12h10 M17.5 12v3 M20.5 12v2",
  wallet: "M4 7V5a2 2 0 0 1 2-2h12v4 M4 7h16v14H4V7Z M15 11h5v6h-5v-6Z M17 14h.01",
  card: "M3 6h18v12H3z M3 10h18 M7 15h3",
  shield: "M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6l-8-3Z m-3 9 2 2 4-4",
  store: "M4 9h16l-1-4H5L4 9Z M5 9v10h14V9 M10 19v-5h4v5",
  cart: "M3 4h2l2 11h11l2-8H6 M9 20h.01 M17 20h.01",
  cal: "M4 6h16v14H4z M4 10h16 M8 3v4 M16 3v4",
  tag: "M3 12V4h8l10 10-8 8L3 12Z M7.5 7.5h.01",
  ask: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M9.1 9a3 3 0 0 1 5.8 1c0 2-2.9 2.3-2.9 4 M12 17h.01",
  alert: "M12 3 2 20h20L12 3Z M12 10v4 M12 17h.01",
  receipt: "M6 3h12v18l-3-2-3 2-3-2-3 2V3Z M9 8h6 M9 12h6",
  flag: "M5 21V4 M5 4h12l-2 4 2 4H5",
  // theme switch
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z M12 2.5v2 M12 19.5v2 M2.5 12h2 M19.5 12h2 M5.3 5.3l1.4 1.4 M17.3 17.3l1.4 1.4 M5.3 18.7l1.4-1.4 M17.3 6.7l1.4-1.4",
  moon: "M19.5 14.6A7.8 7.8 0 1 1 9.4 4.5a6.3 6.3 0 0 0 10.1 10.1Z",
} as const;

export type IconName = keyof typeof ICONS;

/** The irregular shapes from docs/design-system/qedi-system.css (.q-shape[data-shape]). */
export type ShapeName = "pebble" | "arch" | "ticket" | "stamp" | "petal" | "ripple";
