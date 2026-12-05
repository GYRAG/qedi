// MOCK: scripted model for one labeled weekly-basket demo. Real: realModel() / Anthropic.
// All carts, decisions and payments still go through the existing agent loop and bank MCP.
import type { CallModel, ModelReply } from './agent';
import { DEMO_BASKET } from '../../shops/src/catalog';
const use = (name: string, input: Record<string, unknown>): ModelReply => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'fixture_' + crypto.randomUUID(), name, input }] });
const done = (text: string): ModelReply => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });
export const fixtureModel: CallModel = async ({ messages }) => {
  const start = messages.findLastIndex(m => m.role === 'user' && typeof m.content === 'string');
  const turns = messages.slice(start);
  const tools = turns.filter(m => m.role === 'assistant').flatMap(m => Array.isArray(m.content) ? m.content.filter((b: any) => b.type === 'tool_use') : []) as { name: string; input: any }[];
  const last = messages.at(-1)?.content;
  let result: any;
  try { if (Array.isArray(last)) result = JSON.parse(last.at(-1).content); } catch { return done('სატესტო აგენტმა პასუხი ვერ წაიკითხა. გადახდა არ განმეორდება.'); }
  if (!tools.length) {
    if (!String(messages[start]?.content).includes('კვირის კალათა')) return done('ეს მონიშნული სატესტო აგენტი მხოლოდ „კვირის კალათა“-ს სცენარს ასრულებს. თავისუფალი მოთხოვნისთვის ჩართეთ live რეჟიმი.');
    return use('get_my_limits', {});
  }
  if (result?.error) return done(`შეძენა ვერ შესრულდა: ${result.error.code}. ახალი გადახდა არ გამიგზავნია.`);
  const previous = tools.at(-1)!;
  if (previous.name === 'get_my_limits') return use('search_products', { query: ' ' });
  if (previous.name === 'search_products') {
    const tried = new Set(tools.filter(t => t.name === 'create_cart').map(t => t.input.shop_id));
    const candidates = ['shop_a', 'shop_b'].filter(shop => !tried.has(shop) && DEMO_BASKET.every(i => result.results?.some((p: any) => p.shop_id === shop && p.product_id === i.product_id && p.in_stock)));
    if (!candidates.length) return done('104 ₾-იანი კალათა 100 ₾-იან ლიმიტს აღემატება. ბიუჯეტში შესაფერისი ალტერნატივა ვერ მოიძებნა; არაფერი შეძენილა.');
    return use('create_cart', { shop_id: candidates[0], items: DEMO_BASKET });
  }
  if (previous.name === 'create_cart') return use('pay_for_cart', { cart_id: result.payload.id });
  if (previous.name === 'pay_for_cart') {
    if (result.status === 'declined') {
      if (result.reasons?.some((r: string) => r.startsWith('OVER_'))) return use('search_products', { query: ' ' });
      return done(`არაფერი შეძენილა: ${result.reasons?.join(', ')}.`);
    }
    if (result.status === 'awaiting_bank_confirmation') return done('ელოდება ბანკში დადასტურებას. თანხა ჯერ არ ჩამოჭრილა; გადახდა არ განმეორდება.');
    return use('get_payment_status', { payment_id: result.payment_id });
  }
  if (previous.name === 'get_payment_status') {
    if (result.state === 'settled') return done('კვირის კალათა შეძენილია სიმულატორში: 96 ₾, უფასო მიწოდებით. სატესტო ანგარიშიდან ჩამოიჭრა 96 ₾. რეალური ფული არ გამოყენებულა.');
    if (result.state === 'held') return done('თანხა მხოლოდ დაბლოკილია; შეძენის დასრულება ჯერ არ დადასტურებულა.');
    return done('გადახდის შედეგი ჯერ უცნობია. თანხის დასაცავად ახალ გადახდას არ ვაგზავნი.');
  }
  return done('სატესტო სცენარი დასრულდა.');
};
