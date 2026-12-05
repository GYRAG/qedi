import { useEffect, useRef, useState } from 'react';
import type { LiveTaskResult } from '../../../integration/live/session.mts';
import { Button, Chip, Money } from './components/ui';
import { FoldedRing } from './components/FoldedRing';
import { gel } from './format';
import { e } from './engine-text';

type Config = { mode: string; bank_per_order_limit_tetri: number; demo_request: string };
type Task = { request_id: string; status: string; result?: LiveTaskResult };
type Pending = { request_id: string; message: string; alternative: boolean };
const KEY = 'qedi-engine-task-v1';
async function json(url: string, body?: unknown) {
  const response = await fetch('/agent' + url, { ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('REQUEST_FAILED');
  return response.json();
}
export function EngineApp() {
  const [config, setConfig] = useState<Config>();
  const [message, setMessage] = useState('');
  const [alternative, setAlternative] = useState(true);
  const [task, setTask] = useState<Task>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const pending = useRef<Pending | null>(null);
  const locked = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    json('/config').then(c => { if (alive.current) { setConfig(c); if (!pending.current) setMessage(c.demo_request); } }).catch(() => setError(true));
    try { const saved = sessionStorage.getItem(KEY); if (saved) { pending.current = JSON.parse(saved); setMessage(pending.current!.message); setAlternative(pending.current!.alternative); setError(true); } } catch { setError(true); }
    return () => { alive.current = false; };
  }, []);
  async function follow(value: Task) {
    let latest = value;
    while (alive.current) {
      setTask(latest);
      if (latest.status !== 'running') return;
      await new Promise(resolve => setTimeout(resolve, 600));
      latest = await json('/tasks/' + latest.request_id);
    }
  }
  async function submit() {
    if (locked.current || !config) return;
    locked.current = true; setBusy(true); setError(false);
    try {
      if (!pending.current) {
        pending.current = { request_id: crypto.randomUUID(), message, alternative };
        sessionStorage.setItem(KEY, JSON.stringify(pending.current));
      }
      // Replays carry the SAME id/body. Server returns the existing task, never a second purchase.
      await follow(await json('/chat', pending.current));
    } catch { setError(true); } finally { locked.current = false; setBusy(false); }
  }
  const r = task?.result?.response;
  const payment = r?.payment as any;
  const receipt = r?.receipt as any;
  const cart = r?.events.filter(event => event.data?.kind === 'tool_result' && event.data?.tool === 'create_cart')
    .map(event => event.data!.result as any).find(c => c.cart_id === payment?.cart_id);
  const successful = payment?.state === 'captured';
  const summary = successful ? e.captured : payment?.state === 'held' ? e.held : r?.outcome === 'waiting_for_customer' ? e.pending : r?.outcome === 'not_purchased' ? e.noPurchase : e.unknown;
  return <div className="app q-surface">
    <header className="top"><div className="wrap top-row"><span className="brand">Qedi<i>.</i></span><span className="who"><Chip>{config?.mode === 'live' ? e.live : e.fixture}</Chip></span></div></header>
    <main className="wrap">
      <div className="pagehead"><h1>{e.title}</h1></div><p className="mock-note">{e.provider}. {e.scope}</p>
      <section className="hero"><div className="budget"><p className="hero-label">{e.subtitle}</p><p className="amount">{config ? <Money>{gel(config.bank_per_order_limit_tetri)}</Money> : '—'}</p></div><div className="figure" aria-hidden="true"><FoldedRing turn={config?.bank_per_order_limit_tetri}/></div></section>
      <div className="cols"><div className="stack"><section className="panel">
        <form onSubmit={event => { event.preventDefault(); void submit(); }}>
          <label className="q-field">{e.message}<textarea className="q-input engine-input" value={message} maxLength={1000} readOnly={config?.mode === 'fixture'} disabled={busy || !!pending.current} onChange={event => setMessage(event.target.value)} /></label>
          <label className="engine-option"><input type="checkbox" checked={alternative} disabled={busy || !!pending.current} onChange={event => setAlternative(event.target.checked)}/>{e.alternative}</label>
          <Button type="submit" tone="ink" busy={busy} disabled={!config || !message.trim() || !!task && !error}>{pending.current ? e.retry : e.send}</Button>
        </form>
        {busy && <p className="engine-notice" role="status">{e.waiting}</p>}
        {error && <p className="engine-notice" role="alert">{config ? e.error : e.configError}</p>}
        {task?.status === 'unknown' && <p role="alert">{e.unknown}</p>}
        {task?.status === 'completed' && <Button tone="quiet" onClick={() => {sessionStorage.removeItem(KEY); pending.current = null; setTask(undefined); setError(false);}}>{e.newTask}</Button>}
      </section>
      {r && <section className="panel"><h2>{e.result}</h2><p className="engine-notice"><Chip tone={successful ? 'positive' : 'neutral'}>{summary}</Chip></p><p>{r.reply.verified_text}</p><p className="engine-reply">{r.reply.text}</p></section>}
      </div><div className="stack">
      {r?.declined.map(d => <section className="request" key={d.cart_id}><h2>{e.decline} · {gel(d.total_tetri)}</h2><p>{e.reason}</p><p>hold: {d.simulator_hold_requests_when_decided ?? '—'}</p></section>)}
      {cart && <section className="panel"><h2>{e.basket}</h2><ul className="rule-lines">{cart.items.map((item: any) => <li key={item.product_id}>{item.name} × {item.qty}</li>)}</ul><p>{e.delivery}: {gel(payment.delivery_fee_tetri)}</p><p>{e.amount}: <Money>{gel(payment.amount_tetri)}</Money></p><p className="mono engine-id">{payment.payment_id}</p></section>}
      {successful && receipt && <section className="panel"><h2>{receipt.verified ? e.receipt : e.receiptFailed}</h2><p>{e.localSeal}</p></section>}
      {r && <section className="panel"><p>provider hold: {r.simulator.hold_requests_received} · capture: {r.simulator.captures}</p><details><summary>{e.evidence}</summary><pre className="engine-json">{JSON.stringify(r, null, 2)}</pre></details></section>}
      </div></div>
    </main>
  </div>;
}
