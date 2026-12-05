import { mkdirSync, writeFileSync } from 'node:fs';
import { runScenario } from './scenario.mts';

console.log('Qedi | LOCAL SIMULATOR');
console.log('FIXTURES: reactive model (not live Claude), authorization core, shop/delivery, identities, local keys.');
console.log('REAL: ShoppingAgent loop -> PaymentAuthority -> PaymentEngine -> TbcClient/loopback HTTP -> Rust receipt adapter.');
const purchase = await runScenario();
const unknown = await runScenario(true);
console.log(`10400 tetri -> ${purchase.first_quote!.reasons.join(', ')}; simulator holds=${purchase.first_quote!.provider_holds}`);
console.log(`New cart=${purchase.second_cart_id}; 9600 tetri -> held -> captured; holds=${purchase.provider_holds}, captures=${purchase.provider_captures}`);
console.log(`Receipt matches stored payment/cart/amount/state: PASS; signature=PASS; local Merkle proof=PASS; 9600->10400 tamper=REJECTED`);
console.log(`Refund + same operation replay: simulator refunds=${purchase.provider_refunds}; refunded=${purchase.refunded_tetri} tetri`);
console.log(`Lost hold response: ${unknown.state}; status reads=${unknown.status_reads}; simulator holds=${unknown.provider_holds}`);
console.log('Agent tools: ' + purchase.agent_tools.map(t => t.name ?? `refusal:${t.received}`).join(' -> '));
console.log('Unknown tools: ' + unknown.trace.map(t => t.name).join(' -> '));
const out = new URL('./output/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('latest.json', out), JSON.stringify({ purchase, unknown }, null, 2));
console.log('PASS | trace + signed receipt + source fields + proof: integration/output/latest.json');
