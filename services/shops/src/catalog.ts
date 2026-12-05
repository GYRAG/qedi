// MOCK: fictional Georgian supermarket. Real: a merchant's live catalog behind the same MCP tools.
import type { Category, Product, Tetri } from "./shared-shim.js";

export interface DeliverySlot {
  slot_id: string;
  label: string;          // Georgian, shown to the agent and the customer
  fee_tetri: Tetri;
  available: boolean;
}

export interface ShopConfig {
  shop_id: string;
  name: string;
  products: Product[];
  slots: DeliverySlot[];
}

const p = (product_id: string, name: string, category: Category, price_tetri: Tetri, description: string): Product =>
  ({ product_id, name, category, price_tetri, in_stock: true, description });

/**
 * Prices are set so the demo weekly basket (DEMO_BASKET) is exactly 96₾.
 * With the free evening slot the total stays 96₾; with paid delivery it becomes 104₾ (over a 100₾ per-order rule).
 */
export function shopA(): ShopConfig {
  return {
    shop_id: "shop_a",
    name: "სუპერმარკეტი „ბაზარი“ (სატესტო)",
    products: [
      p("milk_1l", "რძე 3.2%, 1 ლ", "food", 450, "ადგილობრივი რძე, 1 ლიტრი."),
      p("bread_shoti", "შოთის პური", "food", 150, "ახლად გამომცხვარი შოთი."),
      p("eggs_10", "კვერცხი, 10 ცალი", "food", 650, "C1 კატეგორიის კვერცხი."),
      p("cheese_imeruli_1kg", "იმერული ყველი, 1 კგ", "food", 1800, "ახალი იმერული ყველი."),
      p("chicken_fillet_1kg", "ქათმის ფილე, 1 კგ", "food", 1600, "გაციებული ქათმის ფილე."),
      p("potato_2kg", "კარტოფილი, 2 კგ", "food", 300, "ახალციხის კარტოფილი."),
      p("tomato_1kg", "პომიდორი, 1 კგ", "food", 550, "სათბურის პომიდორი."),
      p("cucumber_1kg", "კიტრი, 1 კგ", "food", 400, "ადგილობრივი კიტრი."),
      p("pasta_500g", "მაკარონი, 500 გ", "food", 350, "მაგარი ხორბლის მაკარონი."),
      p("rice_1kg", "ბრინჯი, 1 კგ", "food", 480, "გრძელმარცვლოვანი ბრინჯი."),
      p("oil_sunflower_1l", "მზესუმზირის ზეთი, 1 ლ", "food", 690, "რაფინირებული ზეთი."),
      p("matsoni_500g", "მაწონი, 500 გ", "food", 320, "ტრადიციული მაწონი."),
      p("banana_1kg", "ბანანი, 1 კგ", "food", 450, "მწიფე ბანანი."),
      p("apple_1kg", "ვაშლი, 1 კგ", "food", 490, "გორული ვაშლი."),
      p("sugar_1kg", "შაქარი, 1 კგ", "food", 290, "თეთრი შაქარი."),
      p("tea_100", "შავი ჩაი, 100 პაკეტი", "food", 890, "ქართული შავი ჩაი."),
      p("coffee_250g", "დაფქული ყავა, 250 გ", "food", 1450, "საშუალო მოხალვის ყავა."),
      p("butter_200g", "კარაქი, 200 გ", "food", 690, "82% ცხიმიანობის კარაქი."),
      p("borjomi_1l", "ბორჯომი, 1 ლ", "food", 280, "მინერალური წყალი."),
      p("dish_soap_1l", "ჭურჭლის სარეცხი, 1 ლ", "household", 590, "ლიმნის სურნელით."),
      p("toilet_paper_8", "ტუალეტის ქაღალდი, 8 ცალი", "household", 990, "ორფენიანი."),
      p("detergent_3kg", "სარეცხი ფხვნილი, 3 კგ", "household", 2490, "ავტომატური რეცხვისთვის."),
      p("paracetamol_500", "პარაცეტამოლი 500 მგ, 10 ტაბლეტი", "pharmacy", 250, "ურეცეპტო."),
    ],
    slots: [
      { slot_id: "today_express", label: "დღესვე, 2 საათში", fee_tetri: 800, available: true },
      { slot_id: "tomorrow_morning", label: "ხვალ, 09:00–12:00", fee_tetri: 800, available: true },
      // The demo switch turns this one off (POST /admin/delivery/free-slot).
      { slot_id: "tomorrow_evening_free", label: "ხვალ, 18:00–21:00 (უფასო მიწოდება)", fee_tetri: 0, available: true },
    ],
  };
}

/** The demo weekly basket: exactly 9 600 tetri (96₾). */
export const DEMO_BASKET: { product_id: string; qty: number }[] = [
  { product_id: "milk_1l", qty: 2 },
  { product_id: "bread_shoti", qty: 2 },
  { product_id: "eggs_10", qty: 1 },
  { product_id: "cheese_imeruli_1kg", qty: 1 },
  { product_id: "chicken_fillet_1kg", qty: 1 },
  { product_id: "potato_2kg", qty: 1 },
  { product_id: "tomato_1kg", qty: 1 },
  { product_id: "cucumber_1kg", qty: 1 },
  { product_id: "pasta_500g", qty: 1 },
  { product_id: "rice_1kg", qty: 1 },
  { product_id: "oil_sunflower_1l", qty: 1 },
  { product_id: "matsoni_500g", qty: 2 },
  { product_id: "banana_1kg", qty: 1 },
  { product_id: "apple_1kg", qty: 1 },
];
