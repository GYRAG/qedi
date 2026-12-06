// MOCK: weekly-basket script for offline rehearsals; real mode uses the existing Claude adapter.
// Prices, signed carts, authorization and payments still come from actual bank MCP calls.
import { DEMO_BASKET } from '../../shops/src/catalog';
import type { CallModel, ModelReply } from './agent';
const tool = (name: string, input: Record<string, unknown>): ModelReply => ({stop_reason:'tool_use',content:[{type:'tool_use',id:'fixture_'+crypto.randomUUID(),name,input}]});
const done = (text: string): ModelReply => ({stop_reason:'end_turn',content:[{type:'text',text}]});
export const fixtureModel: CallModel = async ({messages}) => {
  const start = messages.findLastIndex(m => m.role === 'user' && typeof m.content === 'string');
  const message = String(messages[start]?.content);
  if (!message.includes('კვირის კალათა')) return done('სატესტო სცენარი მხოლოდ კვირის კალათას უჭერს მხარს. თავისუფალი მოთხოვნისთვის გამოიყენეთ Claude-ის რეჟიმი.');
  const cap = Number(/(\d+)\s*ლარამდე/.exec(message)?.[1]);
  if (!Number.isSafeInteger(cap) || cap <= 0) return done('მიუთითეთ დავალების ლიმიტი, მაგალითად: კვირის კალათა მიყიდე, მიწოდებიანად 100 ლარამდე.');
  const turns = messages.slice(start);
  const calls = turns.filter(m=>m.role==='assistant').flatMap(m=>Array.isArray(m.content)?m.content.filter((b:any)=>b.type==='tool_use'):[]) as any[];
  const results = turns.filter(m=>m.role==='user' && Array.isArray(m.content)).flatMap(m=>(m.content as any[]).filter(b=>b.type==='tool_result')).map(b=>{try{return JSON.parse(b.content);}catch{return {};}});
  const last = calls.at(-1); const result = results.at(-1);
  if (!last) return tool('get_my_limits',{});
  if (result?.error) return done('სატესტო სცენარი შეჩერდა: '+result.error.code+'. გადახდას არ ვიმეორებ.');
  if (last.name==='get_my_limits') return tool('search_products',{query:' '});
  if (last.name==='search_products') return tool('create_cart',{shop_id:'shop_a',items:DEMO_BASKET});
  if (last.name==='create_cart' && calls.filter(c=>c.name==='create_cart').length===1) return tool('create_cart',{shop_id:'shop_b',items:DEMO_BASKET});
  if (last.name==='create_cart') {
    const carts=results.filter(r=>r?.payload?.items).map(r=>r.payload).sort((a,b)=>a.total_tetri-b.total_tetri);
    const cart=carts.find(c=>c.total_tetri<=cap*100);
    if (!cart) return done(`მიწოდებიანად ყველაზე იაფი შეთავაზებაა ${(carts[0].total_tetri/100).toFixed(2)} ₾; ${cap} ₾-იან ბიუჯეტში ვერ მოიძებნა. არაფერი შეძენილა.`);
    return tool('pay_for_cart',{cart_id:cart.id});
  }
  if (last.name==='pay_for_cart') {
    if(result.status==='pending_approval')return done('საჭიროა Qedi-ში ამ კალათის ცალკე დადასტურება. გადახდა ჯერ არ გაგზავნილა.');
    if(result.status==='declined')return done('ბანკმა ამ შეკვეთაზე უარი თქვა. თანხა არ ჩამოჭრილა.');
    return tool('get_payment_status',{payment_id:result.payment_id});
  }
  if(last.name==='get_payment_status') {
    const cart=results.find(r=>r?.payload?.id===calls.find(c=>c.name==='pay_for_cart')?.input.cart_id)?.payload;
    return done(result.state==='held' ? `კალათის ფასი: ${(cart.total_tetri/100).toFixed(2)} ₾, მიწოდებიანად. თანხა მხოლოდ დაბლოკილია; ჩამოჭრა მიწოდების შემდეგ დადასტურდება.` : 'ბანკი შედეგს ამოწმებს. რეზერვი შენარჩუნებულია; ახალ გადახდას არ ვაგზავნი.');
  }
  return done('ამ მოთხოვნაზე დამატებითი მოქმედება არ შესრულებულა.');
};
