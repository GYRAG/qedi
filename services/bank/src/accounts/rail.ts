import { URLS, type BankAccount } from '@qedi/shared/node';
import type { Rail } from '../ports';
import { AccountRequest, type AccountRecord } from './simulator';

/** Simulator-only client. Production account payments are deliberately unavailable. */
export class AccountRail implements Rail {
  readonly label = 'simulator' as const;
  constructor(readonly base: string = URLS.tbc_mock) {
    const u = new URL(base);
    if (u.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) throw new Error('Account simulator must use local HTTP');
  }
  async call<T>(path: string, body?: unknown): Promise<T> {
    const response = await fetch(this.base + path, { ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Account simulator response ${response.status}`);
    return await response.json() as T;
  }
  async executeHold(): Promise<never> { throw new Error('Account payments do not use a card hold'); }
  async executeAccount(input: AccountRequest): Promise<AccountRecord> {
    return this.checked(input, await this.call('/sim/payments', input));
  }
  async inspectAccount(input: AccountRequest): Promise<AccountRecord> {
    return this.checked(input, await this.call('/sim/payments/' + encodeURIComponent(input.payment_id)));
  }
  private checked(input: AccountRequest, value: unknown): AccountRecord {
    const r = value as AccountRecord;
    if (!r || !r.provider_payment_id || !['settled', 'awaiting_bank_confirmation', 'declined'].includes(r.state)
      || Object.entries(input).some(([k, v]) => r[k as keyof AccountRequest] !== v)) throw new Error('Unverified account payment result');
    return r;
  }
  account() { return this.call<BankAccount>('/sim/account'); }
}
