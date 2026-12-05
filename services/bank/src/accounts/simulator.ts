// MOCK: local account-payment provider. No TBC, cards, credentials or real money.
// Real: separately onboarded Open Banking AIS/PIS with bank consent and verified status reads.
import Fastify from 'fastify';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { hashOf, newId, type BankAccount } from '@qedi/shared/node';

export const AccountRequest = z.strictObject({
  payment_id: z.string().regex(/^pay_[\w-]+$/), account_id: z.string().min(1),
  amount_tetri: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), currency: z.literal('GEL'),
  shop_id: z.string().min(1), cart_hash: z.string().regex(/^[a-f0-9]{64}$/),
});
export type AccountRequest = z.infer<typeof AccountRequest>;
export type AccountRecord = AccountRequest & { provider_payment_id: string; state: 'settled' | 'awaiting_bank_confirmation' | 'declined' };

export function accountSimulator(path: string) {
  const db = new Database(path); db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE IF NOT EXISTS account (id TEXT PRIMARY KEY, balance INTEGER NOT NULL, linked INTEGER NOT NULL);
    INSERT OR IGNORE INTO account VALUES ('account_demo', 50000, 0);
    CREATE TABLE IF NOT EXISTS account_transfers (id TEXT PRIMARY KEY, hash TEXT NOT NULL, json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS account_stats (id INTEGER PRIMARY KEY, dispatches INTEGER NOT NULL, debits INTEGER NOT NULL);
    INSERT OR IGNORE INTO account_stats VALUES (1, 0, 0);`);
  const app = Fastify();
  let next: 'ok' | 'drop' | 'confirm' = 'ok';
  const account = (): BankAccount => {
    const r = db.prepare('SELECT * FROM account WHERE id = ?').get('account_demo') as { id: string; balance: number; linked: number };
    return { id: r.id, masked: 'სატესტო ანგარიში •• 0001', currency: 'GEL', balance_tetri: r.balance, linked: Boolean(r.linked), mode: 'simulator' };
  };
  const read = (id: string): AccountRecord | undefined => {
    const row = db.prepare('SELECT json FROM account_transfers WHERE id = ?').get(id) as { json: string } | undefined;
    return row ? JSON.parse(row.json) as AccountRecord : undefined;
  };
  function settle(record: AccountRecord) {
    const a = account();
    if (!a.linked || a.balance_tetri < record.amount_tetri) record.state = 'declined';
    else {
      db.prepare('UPDATE account SET balance = balance - ? WHERE id = ?').run(record.amount_tetri, a.id);
      db.prepare('UPDATE account_stats SET debits = debits + 1 WHERE id = 1').run(); record.state = 'settled';
    }
  }
  app.get('/health', async () => ({ ok: true, mode: 'account-simulator', real_money: false }));
  app.get('/sim/account', async () => account());
  app.post('/sim/account/connect', async () => { db.prepare('UPDATE account SET linked = 1').run(); return account(); });
  app.post('/sim/account/disconnect', async () => { db.prepare('UPDATE account SET linked = 0').run(); return account(); });
  app.get('/sim/stats', async () => {
    const row = db.prepare('SELECT dispatches, debits FROM account_stats WHERE id = 1').get() as { dispatches: number; debits: number };
    return { ...row, mode: 'account-simulator', real_money: false };
  });
  app.post('/sim/next', async (req, reply) => {
    const p = z.strictObject({ outcome: z.enum(['ok', 'drop', 'confirm']) }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: 'INVALID_OUTCOME' }); next = p.data.outcome; return { ok: true };
  });
  app.post('/sim/payments', async (req, reply) => {
    const parsed = AccountRequest.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'INVALID_PAYMENT' });
    const input = parsed.data; const hash = hashOf(input); const outcome = next; next = 'ok';
    const result = db.transaction(() => {
      db.prepare('UPDATE account_stats SET dispatches = dispatches + 1 WHERE id = 1').run();
      const prior = db.prepare('SELECT hash, json FROM account_transfers WHERE id = ?').get(input.payment_id) as { hash: string; json: string } | undefined;
      if (prior) return prior.hash === hash ? JSON.parse(prior.json) as AccountRecord : undefined;
      const record: AccountRecord = { ...input, provider_payment_id: newId('pay'), state: 'awaiting_bank_confirmation' };
      if (input.account_id !== account().id || !account().linked) record.state = 'declined';
      else if (outcome !== 'confirm') settle(record);
      db.prepare('INSERT INTO account_transfers VALUES (?, ?, ?)').run(input.payment_id, hash, JSON.stringify(record));
      return record;
    }).immediate();
    if (!result) return reply.code(409).send({ error: 'IDEMPOTENCY_CONFLICT' });
    if (outcome === 'drop') { reply.hijack(); reply.raw.destroy(); return; }
    return result;
  });
  app.get<{ Params: { id: string } }>('/sim/payments/:id', async (req, reply) => read(req.params.id) ?? reply.code(404).send({ error: 'NOT_FOUND' }));
  app.post<{ Params: { id: string } }>('/sim/payments/:id/confirm', async (req, reply) => {
    const result = db.transaction(() => {
      const record = read(req.params.id); if (!record) return undefined;
      if (record.state === 'awaiting_bank_confirmation') { settle(record); db.prepare('UPDATE account_transfers SET json = ? WHERE id = ?').run(JSON.stringify(record), record.payment_id); }
      return record;
    }).immediate();
    return result ?? reply.code(404).send({ error: 'NOT_FOUND' });
  });
  app.addHook('onClose', async () => { db.close(); });
  return app;
}
