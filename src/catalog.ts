// Demo catalog for the sandbox tech shop „ქედი ტექ“.
// Product names and prices were taken from public listings of a Georgian electronics retailer (December 2026) so the
// agent shops a realistic catalog. This is a sandbox: nothing is sold, prices may differ from the real store,
// and no retailer branding or product photos are used.
import type { Product } from "./shared-shim.js";

export type Kind = "phone" | "headphones";
export type Form = "over-ear" | "on-ear" | "in-ear" | "earbuds" | "wired";

export interface TechProduct extends Product {
  kind: Kind;
  brand: string;
  color: string;
  old_price_tetri?: number;
  specs: Record<string, string | number | boolean>;
  tags: string[];          // Georgian/English search words
}

export interface DeliverySlot { slot_id: string; label: string; fee_tetri: number; available: boolean; eta: string }

export interface ShopConfig { shop_id: string; name: string; products: TechProduct[]; slots: DeliverySlot[] }

const t = (lari: number) => Math.round(lari * 100);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function phone(name: string, brand: string, price: number, old: number | undefined, ram: number, storage: number, g5: boolean, color: string, extra: Record<string, string | number | boolean> = {}, in_stock = true): TechProduct {
  return {
    product_id: slug(name), name, brand, kind: "phone", category: "electronics", color,
    price_tetri: t(price), ...(old ? { old_price_tetri: t(old) } : {}), in_stock,
    specs: { ram_gb: ram, storage_gb: storage, "5g": g5, ...extra },
    tags: ["ტელეფონი", "მობილური", "phone", brand.toLowerCase(), color.toLowerCase(), ...(extra.feature_phone ? ["ღილაკებიანი", "feature phone"] : ["სმარტფონი", "smartphone", `${storage}gb`]), ...(g5 ? ["5g"] : [])],
    description: extra.feature_phone
      ? `${brand} ღილაკებიანი ტელეფონი, ორი SIM ბარათით, 4G. ფერი: ${color}.`
      : `${brand} სმარტფონი: ${ram > 0 ? `${ram} GB ოპერატიული, ` : ""}${storage} GB მეხსიერება${g5 ? ", 5G" : ""}. ფერი: ${color}.`,
  };
}

function audio(name: string, brand: string, price: number, old: number | undefined, form: Form, anc: boolean, wireless: boolean, color: string, extra: Record<string, string | number | boolean> = {}, in_stock = true): TechProduct {
  const formKa: Record<Form, string> = { "over-ear": "ყურზე ჩამოსაცმელი", "on-ear": "ყურზე დასადები", "in-ear": "ყურში ჩასადები", earbuds: "უსადენო ყურსასმენი (buds)", wired: "სადენიანი" };
  return {
    product_id: slug(name), name, brand, kind: "headphones", category: "electronics", color,
    price_tetri: t(price), ...(old ? { old_price_tetri: t(old) } : {}), in_stock,
    specs: { form, anc, wireless, ...extra },
    tags: ["ყურსასმენი", "ყურსასმენები", "headphones", "audio", brand.toLowerCase(), color.toLowerCase(), form, formKa[form],
      ...(anc ? ["anc", "noise cancelling", "ხმის დახშობა", "ხმაურის ჩახშობა"] : []), ...(wireless ? ["უსადენო", "wireless", "bluetooth"] : ["სადენიანი", "wired"])],
    description: `${brand} — ${formKa[form]}${anc ? ", აქტიური ხმის დახშობით (ANC)" : ""}${wireless ? ", უსადენო" : ""}. ფერი: ${color}.`,
  };
}

export function techShop(): ShopConfig {
  const phones: TechProduct[] = [
    phone("Apple iPhone 18 Pro 256GB Burgundy", "Apple", 4169, 4399, 0, 256, true, "Burgundy", { esim_only: false }),
    phone("Apple iPhone 18 Pro 512GB Silver", "Apple", 4829, 5149, 0, 512, true, "Silver"),
    phone("Apple iPhone 17 Pro Max 256GB Deep Blue", "Apple", 4629, undefined, 0, 256, true, "Deep Blue"),
    phone("Apple iPhone 17 Pro 256GB Silver", "Apple", 4229, undefined, 0, 256, true, "Silver"),
    phone("Apple iPhone 17 e-SIM Only 256GB Sage", "Apple", 2799, 2899, 0, 256, true, "Sage", { esim_only: true }),
    phone("Apple iPhone 16 128GB Teal", "Apple", 2429, 2699, 0, 128, true, "Teal"),
    phone("Apple iPhone 16 Pro Max 256GB White Titanium", "Apple", 3839, undefined, 0, 256, true, "White Titanium"),
    phone("Apple iPhone 15 256GB Pink", "Apple", 2549, 2799, 0, 256, true, "Pink"),
    phone("Apple iPhone 14 128GB Midnight", "Apple", 1749, undefined, 0, 128, true, "Midnight"),
    phone("Samsung Galaxy S26 Ultra 5G 12/256GB Black", "Samsung", 2799, 2999, 12, 256, true, "Black", { battery_mah: 5000 }),
    phone("Samsung Galaxy S25 Ultra 5G 12/256GB Titanium Jet Black", "Samsung", 2599, 2899, 12, 256, true, "Titanium Jet Black"),
    phone("Samsung Galaxy S24 5G 8/128GB Marble Grey", "Samsung", 1649, undefined, 8, 128, true, "Marble Grey", { battery_mah: 4000 }),
    phone("Samsung Galaxy S23 5G 8/128GB Green", "Samsung", 1749, undefined, 8, 128, true, "Green", { battery_mah: 3900 }),
    phone("Samsung Galaxy A57 5G 8/128GB Violet", "Samsung", 1149, undefined, 8, 128, true, "Violet"),
    phone("Samsung Galaxy A56 5G 8/128GB Graphite", "Samsung", 999, undefined, 8, 128, true, "Graphite"),
    phone("Samsung Galaxy A37 5G 8/128GB Dark Green", "Samsung", 949, undefined, 8, 128, true, "Dark Green"),
    phone("Samsung Galaxy A36 5G 8/256GB Black", "Samsung", 909, undefined, 8, 256, true, "Black"),
    phone("Samsung Galaxy A27 5G 6/128GB Blue", "Samsung", 779, undefined, 6, 128, true, "Blue"),
    phone("Samsung Galaxy A55 5G 8/128GB Navy", "Samsung", 689, 789, 8, 128, true, "Navy"),
    phone("Samsung Galaxy A16 LTE 4/128GB Green", "Samsung", 459, undefined, 4, 128, false, "Green"),
    phone("Samsung Galaxy A06 4/64GB Blue", "Samsung", 259, undefined, 4, 64, false, "Blue", { battery_mah: 5000 }),
    phone("Xiaomi Redmi Note 17 Pro Max 5G 8/512GB Cloud Blush", "Xiaomi", 1299, 1399, 8, 512, true, "Cloud Blush"),
    phone("Xiaomi Redmi Note 17 Pro 5G 8/256GB Purple", "Xiaomi", 979, undefined, 8, 256, true, "Purple"),
    phone("Xiaomi Redmi Note 17 4G 6/256GB Teal", "Xiaomi", 659, undefined, 6, 256, false, "Teal"),
    phone("Xiaomi Redmi 17 NFC 5G 4/256GB Blue", "Xiaomi", 579, undefined, 4, 256, true, "Blue", { nfc: true }),
    phone("Xiaomi Redmi 17 NFC 5G 4/128GB Black", "Xiaomi", 499, undefined, 4, 128, true, "Black", { nfc: true }),
    phone("Xiaomi Redmi 15 LTE 8/128GB Black", "Xiaomi", 349, undefined, 8, 128, false, "Black"),
    phone("Xiaomi Redmi 14C 6/128GB Black", "Xiaomi", 299, undefined, 6, 128, false, "Black", { battery_mah: 5160 }),
    phone("Xiaomi Redmi A5 LTE 4/128GB Black", "Xiaomi", 279, undefined, 4, 128, false, "Black"),
    phone("Xiaomi Redmi A3 4/128GB Black", "Xiaomi", 229, undefined, 4, 128, false, "Black", {}, false),
    phone("Nokia 210 Dual Sim 4G Dark Blue", "Nokia", 189, undefined, 0, 0, false, "Dark Blue", { feature_phone: true }),
    phone("HMD 105 4G Dual Sim Black", "HMD", 119, undefined, 0, 0, false, "Black", { feature_phone: true }),
  ];

  const headphones: TechProduct[] = [
    audio("Apple AirPods Max 2 Midnight", "Apple", 1999, undefined, "over-ear", true, true, "Midnight"),
    audio("Apple AirPods Pro 3 White", "Apple", 679, undefined, "earbuds", true, true, "White"),
    audio("Apple AirPods 4 with Active Noise Cancellation", "Apple", 549, undefined, "earbuds", true, true, "White"),
    audio("Apple EarPods USB-C White", "Apple", 89, undefined, "wired", false, false, "White"),
    audio("Sony WH-1000XM6 Black", "Sony", 1069, 1249, "over-ear", true, true, "Black", { battery_hours: 30 }),
    audio("Sony WF-1000XM6 Black", "Sony", 779, 849, "earbuds", true, true, "Black"),
    audio("Sony LinkBuds Clip WF-LC900 Black", "Sony", 549, undefined, "earbuds", false, true, "Black", { open_ear: true }),
    audio("Sony WH-CH530 White", "Sony", 159, undefined, "on-ear", false, true, "White"),
    audio("Sony WH-CH520 Yellow", "Sony", 95, undefined, "on-ear", false, true, "Yellow"),
    audio("Sony WF-C510 Black", "Sony", 139, 179, "earbuds", false, true, "Black"),
    audio("Bose QuietComfort Ultra Headphones 2nd Gen Black", "Bose", 1099, 1199, "over-ear", true, true, "Black"),
    audio("Bose QuietComfort Ultra Earbuds Gen 2 Black", "Bose", 749, 899, "earbuds", true, true, "Black"),
    audio("Beats Studio Pro Black", "Beats", 649, undefined, "over-ear", true, true, "Black"),
    audio("Samsung Galaxy Buds 4 Pro White", "Samsung", 539, undefined, "earbuds", true, true, "White"),
    audio("Samsung Galaxy Buds 4 Black", "Samsung", 399, undefined, "earbuds", true, true, "Black"),
    audio("Samsung Galaxy Buds 3 Pro Silver", "Samsung", 389, undefined, "earbuds", true, true, "Silver"),
    audio("Samsung Galaxy Buds FE White", "Samsung", 179, undefined, "earbuds", true, true, "White"),
    audio("Samsung Buds Core Black", "Samsung", 119, undefined, "earbuds", false, true, "Black"),
    audio("JBL Live 780 NC White", "JBL", 359, 479, "over-ear", true, true, "White"),
    audio("JBL Live 680 NC Sand", "JBL", 279, 379, "on-ear", true, true, "Sand"),
    audio("JBL Tune 770 NC Black", "JBL", 279, undefined, "over-ear", true, true, "Black"),
    audio("JBL Tune 780 NC Lavender", "JBL", 259, 349, "over-ear", true, true, "Lavender"),
    audio("JBL Tune 730 BT Lavender", "JBL", 109, 149, "on-ear", false, true, "Lavender"),
    audio("JBL Live Buds 4 Black", "JBL", 399, 529, "earbuds", true, true, "Black"),
    audio("JBL Tune Beam 2 Turquoise", "JBL", 199, 249, "earbuds", true, true, "Turquoise"),
    audio("JBL Vibe Beam 2 Black", "JBL", 169, undefined, "earbuds", false, true, "Black"),
    audio("JBL Quantum 910X Wireless Gaming Black", "JBL", 549, 629, "over-ear", true, true, "Black", { gaming: true }),
    audio("Razer BlackShark V2 X Green", "Razer", 179, undefined, "over-ear", false, false, "Green", { gaming: true }),
    audio("Xiaomi Redmi Buds 8 Pro Blue", "Xiaomi", 189, undefined, "earbuds", true, true, "Blue"),
    audio("Xiaomi Redmi Buds 8 White", "Xiaomi", 129, undefined, "earbuds", false, true, "White"),
    audio("Anker Soundcore R60i NC White", "Anker", 129, undefined, "earbuds", true, true, "White"),
    audio("Anker Soundcore Liberty Buds 2 Black", "Anker", 399, undefined, "earbuds", true, true, "Black", {}, false),
    audio("Xiaomi Type-C Earphones White", "Xiaomi", 39, undefined, "wired", false, false, "White"),
  ];

  return {
    shop_id: "shop_a",
    name: "ქედი ტექ",
    products: [...phones, ...headphones],
    slots: [
      // The demo switch turns pickup off (POST /admin/delivery/free-slot { available: false }).
      { slot_id: "pickup_tomorrow", label: "ფილიალიდან გატანა, ხვალიდან", fee_tetri: 0, available: true, eta: "ხვალ 11:00-დან" },
      { slot_id: "courier_tomorrow", label: "კურიერი, ხვალ", fee_tetri: 1000, available: true, eta: "ხვალ 10:00–19:00" },
      { slot_id: "express_today", label: "ექსპრეს მიწოდება, დღესვე", fee_tetri: 2500, available: true, eta: "3 საათში" },
    ],
  };
}

/**
 * Demo basket for the acceptance checks: one pair of noise-cancelling headphones (279₾).
 * With courier delivery it's 289₾ (under a 300₾ per-order rule); with express delivery it's 304₾ (over it).
 * JBL Live 680 NC and JBL Tune 770 NC both cost 279₾, which the same-price swap test uses.
 */
export const DEMO_BASKET = [{ product_id: "jbl-live-680-nc-sand", qty: 1 }];
export const SAME_PRICE_SWAP = { from: "jbl-live-680-nc-sand", to: "jbl-tune-770-nc-black" };

// Product photos: lead images of Wikipedia articles (Wikimedia Commons, free licences), checked on 2026-12-05.
// Models without a free photo of the same or a very close model get no photo; the storefront draws a picture instead.
const W = "https://thumb.wikimedia.org/wikipedia/commons/thumb/";
const PHOTOS: Record<string, { src: string; article: string }> = {
  "IPhone 18 Pro": { src: W + "6/6e/IPhone_18_Pro_Vector.svg/500px-IPhone_18_Pro_Vector.svg.png", article: "IPhone_18_Pro" },
  "IPhone 17 Pro": { src: W + "f/f5/IPhone_17_Pro_Vector.svg/500px-IPhone_17_Pro_Vector.svg.png", article: "IPhone_17_Pro" },
  "IPhone 17": { src: W + "e/e6/IPhone_17_Vector.svg/500px-IPhone_17_Vector.svg.png", article: "IPhone_17" },
  "IPhone 16 Pro": { src: W + "d/d2/IPhone_16_Pro_Vector.svg/500px-IPhone_16_Pro_Vector.svg.png", article: "IPhone_16_Pro" },
  "IPhone 16": { src: W + "7/7c/IPhone_16_Vector.svg/500px-IPhone_16_Vector.svg.png", article: "IPhone_16" },
  "IPhone 15": { src: W + "e/ee/IPhone_15_Vector.svg/500px-IPhone_15_Vector.svg.png", article: "IPhone_15" },
  "IPhone 14": { src: W + "6/61/IPhone_14_vector.svg/500px-IPhone_14_vector.svg.png", article: "IPhone_14" },
  "Galaxy S26": { src: W + "9/9f/20260227_%EC%82%BC%EC%84%B1_%EA%B0%A4%EB%9F%AD%EC%8B%9C_S26_%EC%8B%9C%EB%A6%AC%EC%A6%88.jpg/500px-20260227_%EC%82%BC%EC%84%B1_%EA%B0%A4%EB%9F%AD%EC%8B%9C_S26_%EC%8B%9C%EB%A6%AC%EC%A6%88.jpg", article: "Samsung_Galaxy_S26" },
  "Galaxy S24": { src: W + "0/05/Samsung_Galaxy_S24%2C_Sperrbildschirm.JPG/500px-Samsung_Galaxy_S24%2C_Sperrbildschirm.JPG", article: "Samsung_Galaxy_S24" },
  "Galaxy S23": { src: W + "7/79/Galaxy_S23.png/500px-Galaxy_S23.png", article: "Samsung_Galaxy_S23" },
  "Galaxy A57": { src: W + "c/c8/Samsung_Galaxy_A57_5G.jpg/500px-Samsung_Galaxy_A57_5G.jpg", article: "Samsung_Galaxy_A57_5G" },
  "Galaxy A56": { src: W + "e/ef/Samsung_Galaxy_A56_5G_2025.jpg/500px-Samsung_Galaxy_A56_5G_2025.jpg", article: "Samsung_Galaxy_A56_5G" },
  "Galaxy A55": { src: W + "8/8b/Samsung_Galaxy_A55_5G_2024.jpg/500px-Samsung_Galaxy_A55_5G_2024.jpg", article: "Samsung_Galaxy_A55_5G" },
  "Galaxy A36": { src: W + "d/d5/Samsung_Galaxy_A36_5G_2025.jpg/500px-Samsung_Galaxy_A36_5G_2025.jpg", article: "Samsung_Galaxy_A36_5G" },
  "Galaxy A27": { src: W + "4/4c/Samsung_Galaxy_A27_5G_front_panel.jpg/500px-Samsung_Galaxy_A27_5G_front_panel.jpg", article: "Samsung_Galaxy_A27_5G" },
  "Galaxy A16": { src: W + "d/dc/Samsung_Galaxy_A16_5G_2025.jpg/500px-Samsung_Galaxy_A16_5G_2025.jpg", article: "Samsung_Galaxy_A16" },
  "Galaxy A06": { src: W + "0/0a/Samsung_Galaxy_A06_5G_2025.jpg/500px-Samsung_Galaxy_A06_5G_2025.jpg", article: "Samsung_Galaxy_A06" },
  "Redmi 15": { src: W + "f/fb/Redmi_15_front.jpg/500px-Redmi_15_front.jpg", article: "Redmi_15" },
  "Redmi 13C": { src: W + "c/cb/Redmi_13C.jpg/500px-Redmi_13C.jpg", article: "Redmi_13C" },
  "Nokia 215": { src: W + "2/2a/Nokia215front_3530.jpg/500px-Nokia215front_3530.jpg", article: "Nokia_215" },
  "AirPods Max": { src: W + "7/7e/Apple_airpods_max_1.jpg/500px-Apple_airpods_max_1.jpg", article: "AirPods_Max" },
  "AirPods Pro": { src: W + "b/b9/AirPods_Pro_3_with_case.jpg/500px-AirPods_Pro_3_with_case.jpg", article: "AirPods_Pro" },
  "AirPods": { src: W + "1/14/AirPods_4_ANC_and_case.jpg/500px-AirPods_4_ANC_and_case.jpg", article: "AirPods" },
  "EarPods": { src: W + "5/54/Earpods.jpg/500px-Earpods.jpg", article: "EarPods" },
  "Galaxy Buds": { src: W + "a/a5/Samsung_Galaxy_buds.jpg/500px-Samsung_Galaxy_buds.jpg", article: "Samsung_Galaxy_Buds" },
};

/** The free photo used for this product (same model, or the closest sibling with a free photo), or null. */
export function photoOf(p: TechProduct): { src: string; page: string; note?: string } | null {
  const id = p.product_id;
  const pick = (key: string, note?: string) => ({ src: PHOTOS[key].src, page: `https://en.wikipedia.org/wiki/${PHOTOS[key].article}`, ...(note ? { note } : {}) });
  let r: RegExpMatchArray | null;
  if ((r = id.match(/iphone-(\d+)-pro/))) return PHOTOS[`IPhone ${r[1]} Pro`] ? pick(`IPhone ${r[1]} Pro`) : null;
  if ((r = id.match(/iphone-(\d+)/))) return PHOTOS[`IPhone ${r[1]}`] ? pick(`IPhone ${r[1]}`) : null;
  if (id.includes("galaxy-s25")) return pick("Galaxy S26", "ფოტოზე მსგავსი მოდელია");
  if ((r = id.match(/galaxy-s(\d+)/))) return PHOTOS[`Galaxy S${r[1]}`] ? pick(`Galaxy S${r[1]}`) : null;
  if (id.includes("galaxy-a37")) return pick("Galaxy A36", "ფოტოზე მსგავსი მოდელია");
  if ((r = id.match(/galaxy-a(\d+)/))) return PHOTOS[`Galaxy A${r[1]}`] ? pick(`Galaxy A${r[1]}`) : null;
  if (id.includes("redmi-17") || id.includes("redmi-15")) return pick("Redmi 15", id.includes("redmi-17") ? "ფოტოზე მსგავსი მოდელია" : undefined);
  if (id.includes("redmi-14c")) return pick("Redmi 13C", "ფოტოზე მსგავსი მოდელია");
  if (id.includes("nokia-210")) return pick("Nokia 215", "ფოტოზე მსგავსი მოდელია");
  if (id.includes("airpods-max")) return pick("AirPods Max");
  if (id.includes("airpods-pro")) return pick("AirPods Pro");
  if (id.includes("airpods-4")) return pick("AirPods");
  if (id.includes("earpods")) return pick("EarPods");
  if (id.includes("galaxy-buds") || id.includes("samsung-buds")) return pick("Galaxy Buds", "ფოტოზე მსგავსი მოდელია");
  return null;
}
