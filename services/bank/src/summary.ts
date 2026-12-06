import { formatGel, type Category, type Rule } from "@qedi/shared";

const CATEGORY_KA: Record<Category, string> = {
  food: "სურსათი",
  pharmacy: "აფთიაქი",
  household: "საყოფაცხოვრებო",
  electronics: "ელექტრონიკა",
  other: "სხვა",
};

// The names the customer app shows (shopName in apps/web/src/strings.ts); an unknown id shows as itself.
// ponytail: a copy of the app's list. One list in packages/shared once the summary moves there (#10).
const SHOP_KA: Record<string, string> = { shop_a: "სუპერმარკეტი „ბაზარი“", shop_b: "მარკეტი „ფოთოლი“", shop_c: "„ექსპრეს მარკეტი“" };

const tbilisiDate =(iso: string) => new Date(Date.parse(iso) + 4 * 3600_000).toISOString().slice(0, 10);

// Written by code from the stored rule, so the customer reads exactly what the checks enforce.
export function summarize(rule: Rule): string {
  const per = rule.period ? (rule.period.kind === "week" ? "კვირაში" : "თვეში") : "";
  const parts: string[] = [];
  if (rule.period) parts.push(`${per} ${formatGel(rule.period.budget_tetri)}`);
  if (rule.total_budget_tetri !== undefined) parts.push(`სულ ${formatGel(rule.total_budget_tetri)}`);
  if (rule.per_order_max_tetri !== undefined) parts.push(`შეკვეთაზე მაქსიმუმ ${formatGel(rule.per_order_max_tetri)}`);
  parts.push(`კატეგორიები: ${rule.categories.map(c => CATEGORY_KA[c]).join(", ")}`);
  for (const [category, cap] of Object.entries(rule.category_budgets_tetri ?? {})) {
    parts.push(`${CATEGORY_KA[category as Category]}: მაქსიმუმ ${formatGel(cap)}${per ? " " + per : ""}`);
  }
  parts.push(`მაღაზიები: ${rule.shops.map(s => SHOP_KA[s] ?? s).join(", ")}`);
  parts.push(`მოქმედებს ${tbilisiDate(rule.expires_at)}-მდე`);
  parts.push(rule.over_limit === "ask" ? "ლიმიტის გადაჭარბებისას შეგეკითხებით" : "ლიმიტის გადაჭარბებისას გადახდა უარყოფილია");
  return parts.join(" · ");
}
