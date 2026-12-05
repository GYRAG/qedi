import { randomBytes, createPublicKey } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CATEGORIES, CUSTOMER_ID, SHOP_IDS, URLS, hashOf, newId, publicKeyToB64u, verify } from '@qedi/shared/node';
import type { Bank, BankDeps } from '../bank';
import { BankError } from '../ports';
import { AccountRail } from './rail';

/** MOCK: one local demo customer, no bank login. Real: authenticated customer session + bank redirect consent. */
export function registerAccountRoutes(app: FastifyInstance, bank: Bank, deps: BankDeps, rail: AccountRail, identity: { agent_id: string; public_key: string }) {
  const sessions = new Map<string, string>();
  const origin = (value: string | undefined) => !value || [URLS.web, URLS.bank, URLS.web.replace('127.0.0.1', 'localhost'), URLS.bank.replace('127.0.0.1', 'localhost'), URLS.web.replace('localhost', '127.0.0.1'), URLS.bank.replace('localhost', '127.0.0.1')].includes(value);
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/') || req.method === 'GET') return;
    const sid = /(?:^|; )qedi_customer=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
    if (req.headers.authorization || !origin(req.headers.origin) || !sid || sessions.get(sid) !== req.headers['x-qedi-csrf'])
      return reply.code(403).send({ error: { code: 'CUSTOMER_REQUIRED', message: 'Only the customer session may link accounts or change spending permission' } });
  });
  app.get('/api/customer/session', async (req, reply) => {
    if (!origin(req.headers.origin) || req.headers.authorization) return reply.code(403).send({ error: { code: 'CUSTOMER_REQUIRED', message: 'Not an agent tool' } });
    const sid = randomBytes(32).toString('base64url'); const csrf = randomBytes(32).toString('base64url');
    sessions.set(sid, csrf); if (sessions.size > 100) sessions.delete(sessions.keys().next().value!);
    reply.header('Set-Cookie', `qedi_customer=${sid}; HttpOnly; SameSite=Strict; Path=/`);
    return { csrf, customer_id: CUSTOMER_ID, authentication: 'local-customer-simulator' };
  });
  app.get('/api/config', async () => ({ payment_mode: 'account-simulator', real_money: false, customer_auth: 'simulator', agent_mode: process.env.AGENT_MODE ?? 'fixture', identity }));
  app.get('/api/account', async () => rail.account());
  const audit = (kind: 'account.linked' | 'account.disconnected', id: string) => {
    deps.db.prepare('INSERT INTO audit_events (id, at, kind, subject_id) VALUES (?, ?, ?, ?)').run(newId('evt'), new Date().toISOString(), kind, id);
  };
  app.post('/api/account/connect', async () => {
    const a = await rail.call<Awaited<ReturnType<AccountRail['account']>>>('/sim/account/connect', {});
    deps.db.prepare('INSERT INTO account_connections VALUES (?, ?, ?, 1) ON CONFLICT(id) DO UPDATE SET linked = 1')
      .run(a.id, CUSTOMER_ID, a.masked); audit('account.linked', a.id);
    return a;
  });
  app.post('/api/account/disconnect', async () => {
    // Revoke locally before contacting the provider. A failed disconnect cannot leave a spendable permission.
    for (const r of bank.listRules()) if (r.rule.funding.kind === 'bank_account' && r.key.status === 'active') bank.revokeKey(r.key.id);
    deps.db.prepare('UPDATE account_connections SET linked = 0 WHERE customer_id = ?').run(CUSTOMER_ID);
    const a = await rail.call<Awaited<ReturnType<AccountRail['account']>>>('/sim/account/disconnect', {}); audit('account.disconnected', a.id); return a;
  });
  const permission = z.strictObject({
    total_budget_tetri: z.number().int().positive().max(10000000), per_order_max_tetri: z.number().int().positive().max(10000000),
    categories: z.array(z.enum(CATEGORIES)).min(1), shops: z.array(z.enum(SHOP_IDS)).min(1),
    expires_at: z.iso.datetime(), confirmed: z.literal(true),
  });
  app.post('/api/account/permissions', async req => {
    const p = permission.safeParse(req.body); if (!p.success) throw new BankError(400, 'INVALID_PERMISSION', 'Review the agent, categories, shops, expiry and integer-tetri limits');
    const a = await rail.account(); if (!a.linked) throw new BankError(409, 'ACCOUNT_UNAVAILABLE', 'Connect an account first');
    const { confirmed: _confirmed, ...limits } = p.data;
    return bank.createRule({ rule: { ...limits, customer_id: CUSTOMER_ID, funding: { kind: 'bank_account', account_id: a.id, masked: a.masked }, over_limit: 'decline' },
      agent_id: identity.agent_id, agent_public_key: identity.public_key });
  });
  app.get('/api/account/stats', async () => rail.call('/sim/stats'));
  app.post('/api/account/simulator/next', async req => {
    const p = z.strictObject({ outcome: z.enum(['ok', 'drop', 'confirm']) }).safeParse(req.body);
    if (!p.success) throw new BankError(400, 'INVALID_REQUEST', 'Unknown simulator outcome'); return rail.call('/sim/next', p.data);
  });
  app.post<{ Params: { id: string } }>('/api/payments/:id/bank-confirmation', async req => {
    const p = bank.listPayments().find(p => p.id === req.params.id);
    if (!p || p.state !== 'awaiting_bank_confirmation') throw new BankError(409, 'NOT_WAITING', 'This payment is not awaiting bank confirmation');
    const r = bank.listRules().find(r => r.key.id === p.key_id);
    if (!r || r.key.status !== 'active' || Date.parse(r.rule.expires_at) <= Date.now()) throw new BankError(403, 'KEY_REVOKED', 'Permission is no longer active');
    // MOCK: simulates a confirmation on the bank's own page. No claim that Qedi approval is real bank consent.
    await rail.call('/sim/payments/' + encodeURIComponent(p.id) + '/confirm', {});
    return bank.refreshPaymentStatus(p.key_id, p.id);
  });
  app.get<{ Params: { id: string } }>('/api/payments/:id/status', async req => {
    const p = bank.listPayments().find(p => p.id === req.params.id);
    if (!p) throw new BankError(404, 'NOT_FOUND', 'Unknown payment'); return bank.refreshPaymentStatus(p.key_id, p.id);
  });
  app.get<{ Params: { id: string } }>('/api/receipts/:id/verify', async req => {
    const r = bank.listPayments().flatMap(p => p.receipts).find(r => r.payload.id === req.params.id);
    if (!r) throw new BankError(404, 'NOT_FOUND', 'Unknown receipt');
    const p = bank.listPayments().find(p => p.id === r.payload.payment_id)!;
    const signature_valid = verify(r, 'qedi/receipt/v1', createPublicKey(deps.bankPrivateKey));
    const matches = r.payload.payment_id === p.id && r.payload.cart_hash === hashOf(p.cart) && r.payload.amount_tetri === p.amount_tetri;
    return { ok: signature_valid && matches, signature_valid, payment_matches: matches, verifier: 'bank/shared Ed25519', receipt: r,
      public_key: publicKeyToB64u(createPublicKey(deps.bankPrivateKey)), seal: 'not_submitted', solana_tx: null, mode: 'account-simulator' };
  });
}
