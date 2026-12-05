// MOCK: local saved-card linking and delivery controls. Real: TBC-hosted card linking and shop delivery evidence.
// This module never accepts card numbers, changes a spending rule, or confirms a real bank payment.
import type { FastifyInstance } from 'fastify';
import { createPublicKey } from 'node:crypto';
import { hashOf, publicKeyToB64u, verify, URLS } from '@qedi/shared/node';
import type { Bank, BankDeps } from './bank';
import { BankError } from './ports';

export function registerHackathon(app: FastifyInstance, bank: Bank, deps: BankDeps) {
  const simulator = process.env.TBC_MODE !== 'sandbox' && !!deps.savedCard;
  const demoConfirmation = simulator && process.env.QEDI_DEMO_CONFIRMATION === '1';
  const hasPasskey = () => !!deps.db.prepare('SELECT 1 FROM passkeys LIMIT 1').get();
  deps.db.exec('CREATE TABLE IF NOT EXISTS demo_card (id INTEGER PRIMARY KEY, linked INTEGER NOT NULL)');
  const linked = () => !!deps.db.prepare('SELECT linked FROM demo_card WHERE id=1').get();
  const onlySimulator = () => { if (!simulator) throw new BankError(409, 'NOT_AVAILABLE', 'Simulator-only control'); };
  app.addHook('onRequest', async (req, reply) => {
    if (simulator && req.method === 'POST' && ['/api/rules', '/api/rules/draft'].includes(req.url) && !linked())
      return reply.code(409).send({ error: { code: 'CARD_REQUIRED', message: 'First link the labeled simulator card' } });
    // Explicit local fallback only. Never bypass a passkey that is already registered.
    if (demoConfirmation && req.url.startsWith('/api/webauthn/') && !hasPasskey())
      return reply.code(501).send({ error: { code: 'NOT_AVAILABLE', message: 'Explicit local demo confirmation; no passkey verification' } });
  });
  app.get('/api/cards', async () => simulator && linked() ? [{ rec_id: 'demo-card', masked: deps.savedCard!.masked }] : []);
  app.post('/api/cards/save', async () => {
    onlySimulator(); deps.db.prepare('INSERT OR REPLACE INTO demo_card VALUES (1,1)').run();
    return { approval_url: '' };
  });
  app.post('/api/cards/:id/remove', async () => {
    onlySimulator();
    const stopped_keys = bank.listRules().filter(r => r.key.status === 'active').map(r => { bank.revokeKey(r.key.id); return r.key.id; });
    deps.db.prepare('DELETE FROM demo_card').run(); return { ok: true, stopped_keys };
  });
  app.get('/api/demo', async () => ({ simulator, model: process.env.AGENT_MODE === 'fixture' ? 'fixture' : 'claude-opus-5-5', confirmation: demoConfirmation && !hasPasskey() ? 'demo-button' : 'passkey' }));
  app.get('/api/demo/receipts/:id/verify', async req => {
    const id = (req.params as { id: string }).id;
    const row = deps.db.prepare('SELECT signed,payment_id FROM receipts WHERE id=?').get(id) as { signed: string; payment_id: string } | undefined;
    if (!row) throw new BankError(404, 'NOT_FOUND', 'Unknown receipt');
    const receipt = JSON.parse(row.signed);
    const payment = bank.listPayments().find(p => p.id === row.payment_id)!;
    const publicKey = createPublicKey(deps.bankPrivateKey);
    const signature_valid = verify(receipt, 'qedi/receipt/v1', publicKey);
    const binding_valid = receipt.payload.payment_id === payment.id && receipt.payload.cart_hash === hashOf(payment.cart)
      && receipt.payload.amount_tetri === payment.amount_tetri;
    // Contract's pending seal: empty strings mean no published root/transaction, never a finalized proof.
    return { ok: signature_valid && binding_valid, merkle_root: '', solana_tx: '', seal: 'pending', signature_valid, binding_valid, receipt, public_key: publicKeyToB64u(publicKey) };
  });
  app.post('/api/demo/next', async req => {
    onlySimulator(); const outcome = (req.body as { outcome?: string })?.outcome;
    if (!['ok', 'drop', 'drop_no_callback'].includes(outcome ?? '')) throw new BankError(400, 'INVALID_REQUEST', 'Unknown simulator outcome');
    const r = await fetch(URLS.tbc_mock + '/admin/next', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ outcome }) });
    if (!r.ok) throw new BankError(502, 'RAIL_UNAVAILABLE', 'Simulator unavailable');
    return { ok: true };
  });
  app.get('/api/demo/stats', async () => { onlySimulator(); return (await fetch(URLS.tbc_mock + '/admin/stats')).json(); });
  app.get('/api/demo/payments/:id/evidence', async req => {
    onlySimulator(); const id = (req.params as { id: string }).id;
    const r = await fetch(URLS.tbc_mock + '/admin/payments?merchantPaymentId=' + encodeURIComponent(id));
    if (!r.ok) throw new BankError(404, 'NOT_FOUND', 'No simulator record; keep the payment unresolved');
    const p = await r.json() as { payId: string; status: string; amount: number; currency: string; extra2: string };
    return { tbc_pay_id: p.payId, status: p.status, amount_tetri: Math.round(p.amount * 100), currency: p.currency, payment_id: p.extra2, source: 'simulator-only lookup' };
  });
  app.post('/api/demo/payments/:id/deliver', async req => {
    onlySimulator(); const id = (req.params as { id: string }).id;
    const p = bank.listPayments().find(p => p.id === id);
    if (!p) throw new BankError(404, 'NOT_FOUND', 'Unknown payment');
    if (p.state === 'captured') return { state: p.state };
    if (p.state !== 'held' || !p.shop_id || !['shop_a', 'shop_b', 'shop_c'].includes(p.shop_id)) throw new BankError(409, 'INVALID_STATE', 'Delivery requires a held payment');
    const url = URLS[p.shop_id as 'shop_a' | 'shop_b' | 'shop_c'];
    const r = await fetch(url + '/admin/orders/' + encodeURIComponent(id) + '/deliver', { method: 'POST' });
    if (!r.ok) throw new BankError(502, 'DELIVERY_UNAVAILABLE', 'Shop delivery event failed; inspect payment state before retrying');
    return { state: bank.listPayments().find(p => p.id === id)!.state };
  });
}
