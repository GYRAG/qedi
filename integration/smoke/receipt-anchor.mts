// Verifies the captured receipt from customer-probe. Network writes are opt-in and Devnet-only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { hashOf, loadKeys, verify, type Cart, type Receipt, type Signed } from '@qedi/shared/node';
import { explorerUrl } from '@qedi/seal';
import { devnetChain } from '@qedi/seal/devnet';

const args = process.argv.slice(2);
assert.ok(!args.length || (args.length === 1 && args[0] === '--publish') ||
  (args.length === 2 && args[0] === '--verify-tx'), 'Use no arguments, --publish, or --verify-tx <signature>');
const file = new URL('./output/customer-result.json', import.meta.url);
const report = JSON.parse(readFileSync(file, 'utf8'));
const captured = report.scenarios.find((entry: { scenario: string }) => entry.scenario === 'success-captured');
assert.ok(captured, 'Run the customer probe first');
const base = new URL(report.runtime.urls.bank);
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname) && base.protocol === 'http:');
const response = await fetch(new URL('/api/payments', base));
assert.ok(response.ok);
type Payment = { id: string; amount_tetri: number; cart: Cart; receipts: Signed<Receipt>[] };
const payments: Payment[] = await response.json();
const payment = payments.find(row => row.id === captured.payment_id);
assert.ok(payment);
const receipt = payment.receipts.find(row => row.payload.id === captured.receipt.payload.id);
assert.ok(receipt && receipt.signer === 'bank' && verify(receipt, 'qedi/receipt/v1', loadKeys('bank').publicKey));
assert.deepEqual([receipt.payload.payment_id, receipt.payload.cart_hash, receipt.payload.amount_tetri, receipt.payload.state],
  [payment.id, hashOf(payment.cart), payment.amount_tetri, 'captured']);
const digest = hashOf(receipt);
assert.equal(digest, hashOf(captured.receipt));
console.log('Verified signed receipt', receipt.payload.id, 'digest', digest);
if (args.length) {
  const chain = devnetChain();
  // The individual memo carries exactly the canonical signed receipt digest.
  const tx = args[0] === '--publish' ? await chain.write(digest) : args[1]!;
  console.log('Transaction', explorerUrl(tx));
  for (let attempt = 0; ; attempt++) {
    const observed = await chain.read(tx);
    if (observed) {
      assert.equal(observed.memo, digest, 'Devnet memo differs from this receipt');
      if (observed.finalized) break;
    }
    assert.ok(attempt < 30, 'Finality not observed; use --verify-tx with the existing signature');
    await delay(2000);
  }
  console.log('Finalized Devnet receipt digest verified');
}
