import { useRef, useState } from 'react';
import type { BankAccount, Category, Decision } from '@qedi/shared';
import type { PaymentView, RuleView } from '../api/types';
import { accountGet, accountPost, accountChat, verifyAccountReceipt, type ChatEvent } from '../api/account';
import { Button, ErrorText, Loading, Notice, useAction, useLoad } from '../components/ui';
import { accountText as a, categoryName, shopName, stateText } from '../strings';
import { date, gel } from '../format';
import { ruleLines } from '../view';

type Config = { agent_mode: 'fixture' | 'live'; identity: { agent_id: string; public_key: string } };
export function AccountScreen({ tick, onChange }: { tick: number; onChange(): void }) {
  const load = useLoad(() => Promise.all([
    accountGet<BankAccount>('/api/account'), accountGet<RuleView[]>('/api/rules'), accountGet<PaymentView[]>('/api/payments'),
    accountGet<{ dispatches: number; debits: number }>('/api/account/stats'), accountGet<Config>('/api/config'),
  ]), tick);
  const action = useAction(); const submitting = useRef(false);
  const [total, setTotal] = useState(100); const [max, setMax] = useState(100); const [days, setDays] = useState(1);
  const [categories, setCategories] = useState<Category[]>(['food']); const [shops, setShops] = useState(['shop_a', 'shop_b']);
  const [confirmed, setConfirmed] = useState(false); const [message, setMessage] = useState<string>(a.message);
  const [events, setEvents] = useState<ChatEvent[]>([]); const [chatBusy, setChatBusy] = useState(false); const [chatError, setChatError] = useState<string>();
  const [verification, setVerification] = useState<Record<string, boolean>>({});
  const [handoffError, setHandoffError] = useState(false);
  const [requestId, setRequestId] = useState(() => sessionStorage.getItem('qedi_account_task') ?? crypto.randomUUID());
  if (!load.data) return load.error ? <ErrorText error={load.error} /> : <Loading />;
  const [account, rules, payments, stats, config] = load.data;
  const current = rules.find(r => r.rule.funding.kind === 'bank_account');
  const active = current?.key?.status === 'active' && Date.parse(current.rule.expires_at) > Date.now();
  const newTask = () => { const id = crypto.randomUUID(); setRequestId(id); sessionStorage.setItem('qedi_account_task', id); setEvents([]); setChatError(undefined); };
  const grant = () => action.run(async () => {
    setHandoffError(false);
    const result = await accountPost<{ key_id: string; secret: string }>('/api/account/permissions', {
      total_budget_tetri: total * 100, per_order_max_tetri: max * 100, categories, shops,
      expires_at: new Date(Date.now() + days * 86400000).toISOString(), confirmed,
    });
    try {
      const r = await fetch('/agent/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(result) });
      setHandoffError(!r.ok);
    } catch { setHandoffError(true); }
    finally { setConfirmed(false); newTask(); onChange(); }
  });
  const send = async () => {
    if (submitting.current) return; submitting.current = true; setChatBusy(true); setChatError(undefined); setEvents([]);
    sessionStorage.setItem('qedi_account_task', requestId);
    try { await accountChat(message, requestId, event => { setEvents(items => [...items, event]); onChange(); }); }
    catch { setChatError(a.error); }
    finally { submitting.current = false; setChatBusy(false); onChange(); }
  };
  const toggle = <T extends string>(values: T[], value: T, update: (xs: T[]) => void) => { update(values.includes(value) ? values.filter(x => x !== value) : [...values, value]); setConfirmed(false); };
  return <div className="account-flow stack">
    <Notice>{a.banner}</Notice>
    <p className="q-hint">{config.agent_mode === 'fixture' ? a.fixture : a.live}</p>
    <div className="cols">
      <section className="panel stack">
        <h2>{a.connect}</h2><p>{a.linkNote}</p>
        {account.linked ? <><b>{account.masked}</b><p>{a.balance}: <strong>{gel(account.balance_tetri)}</strong></p>
          <Button tone="quiet" busy={action.busy} onClick={() => action.run(async () => { await accountPost('/api/account/disconnect'); onChange(); })}>{a.disconnect}</Button></>
          : <Button tone="action" busy={action.busy} onClick={() => action.run(async () => { await accountPost('/api/account/connect'); onChange(); })}>{a.connect}</Button>}
        <p className="q-hint">{a.noCard}</p>
      </section>
      <section className="panel stack">
        <h2>{a.permission}</h2><p>{a.agent}: <strong>{config.identity.agent_id}</strong></p>
        {active && current ? <><p>{a.active} · {a.expires} {date(current.rule.expires_at)}</p>
          <ul>{ruleLines(current.rule).map(line => <li key={line.label}>{line.value}</li>)}</ul>
          <p>{a.remaining}: <strong>{gel(current.remaining.total_tetri ?? 0)}</strong></p>
          <Button tone="danger" busy={action.busy} onClick={() => action.run(async () => { await accountPost('/api/keys/' + current.key!.id + '/revoke'); onChange(); })}>{a.revoke}</Button></>
          : <>
            {current && <p role="status">{a.revoked}</p>}
            <label>{a.total}<input type="number" min="1" step="1" value={total} onChange={e => { setTotal(Number(e.target.value)); setConfirmed(false); }} /></label>
            <label>{a.perOrder}<input type="number" min="1" step="1" value={max} onChange={e => { setMax(Number(e.target.value)); setConfirmed(false); }} /></label>
            <label>{a.days}<input type="number" min="1" max="30" value={days} onChange={e => { setDays(Number(e.target.value)); setConfirmed(false); }} /></label>
            <fieldset><legend>{a.categories}</legend>{(['food', 'household', 'pharmacy'] as Category[]).map(c => <label key={c}><input type="checkbox" checked={categories.includes(c)} onChange={() => toggle(categories, c, setCategories)} />{categoryName[c]}</label>)}</fieldset>
            <fieldset><legend>{a.shops}</legend>{['shop_a', 'shop_b'].map(s => <label key={s}><input type="checkbox" checked={shops.includes(s)} onChange={() => toggle(shops, s, setShops)} />{shopName(s)}</label>)}</fieldset>
            <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{a.confirm}</label>
            <Button tone="action" busy={action.busy} disabled={!account.linked || !confirmed || !categories.length || !shops.length || !Number.isInteger(total) || !Number.isInteger(max) || total <= 0 || max <= 0 || !Number.isInteger(days) || days < 1 || days > 30} onClick={grant}>{a.grant}</Button>
          </>}
        <p className="q-hint">{a.separation}</p>{handoffError && <p role="alert">{a.handoffFailed}</p>}
      </section>
    </div>
    <section className="panel stack"><h2>{a.chat}</h2><p className="q-hint">{a.basket}</p>
      <label>{a.chat}<textarea value={message} disabled={chatBusy} onChange={e => { setMessage(e.target.value); newTask(); }} /></label>
      <div className="sheet-actions"><Button tone="action" busy={chatBusy} disabled={!active || handoffError || !message.trim()} onClick={() => void send()}>{events.length ? a.retry : a.send}</Button>
        <Button tone="quiet" disabled={chatBusy} onClick={newTask}>{a.newTask}</Button>
        <Button tone="quiet" disabled={chatBusy || !active} onClick={() => action.run(async () => { await accountPost('/api/account/simulator/next', { outcome: 'confirm' }); })}>{a.simulatedBank}</Button></div>
      {chatBusy && <p role="status">{a.waiting}</p>}{chatError && <p role="alert">{chatError}</p>}
      {events.length > 0 && <p className="q-hint">{a.trace}</p>}<ol className="account-steps" aria-live="polite">{events.map((e, i) => <li key={i}>{e.text}{e.type === 'decision' && <small>{(e.data as Decision)?.status}</small>}</li>)}</ol>
    </section>
    <section className="panel stack"><h2>{a.ledger}</h2>
      <p>{a.dispatches}: <strong data-testid="account-dispatches">{stats.dispatches}</strong> · {a.debits}: <strong data-testid="account-debits">{stats.debits}</strong></p>
      {payments.map(p => <article key={p.id} className="account-payment">
        <h3>{stateText[p.state].label} · {gel(p.amount_tetri)}</h3><p className="mono">{p.id}</p>
        {p.reasons.length > 0 && <p>{p.reasons.join(', ')}</p>}
        {p.cart && <p>{shopName(p.cart.shop_id)} · {a.totalNote}</p>}
        {p.state === 'awaiting_bank_confirmation' && <Button tone="action" busy={action.busy} onClick={() => action.run(async () => { await accountPost('/api/payments/' + p.id + '/bank-confirmation'); onChange(); })}>{a.bankConfirm}</Button>}
        {p.state === 'unknown' && <Button tone="quiet" onClick={() => action.run(async () => { await accountGet('/api/payments/' + p.id + '/status'); onChange(); })}>get_payment_status</Button>}
        {p.state === 'settled' && p.receipts.at(-1) && <><p>{a.receipt}: <span className="mono">{p.receipts.at(-1)!.payload.id}</span></p>
          <Button tone="quiet" onClick={() => action.run(async () => { const ok = await verifyAccountReceipt(p.receipts.at(-1)!.payload.id, p); setVerification(v => ({ ...v, [p.id]: ok })); })}>{a.verify}</Button>
          {verification[p.id] !== undefined && <p role="status">{verification[p.id] ? a.verified : a.unverified}</p>}<p className="q-hint">{a.noSeal}</p></>}
      </article>)}
    </section>
    <ErrorText error={action.error ?? load.error} />
  </div>;
}
