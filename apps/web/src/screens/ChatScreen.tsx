import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { api, ApiError, type PaymentView, type RuleView } from "../api";
import { applyEvent, endTurn, movedOn, type ChatItem, type ChatTurn } from "../chat";
import { Button, ErrorText, Icon, Notice, errorText, useAction, useLoad } from "../components/ui";
import { CartBreakdown } from "../components/PaymentSummary";
import { RepeatOutcome, AnswerText } from "../components/ChatOutcome";
import { OfferComparison } from "../components/Offers";
import { comparisonOf } from "../offers";
import { useDemoInfo } from "../components/DemoMode";
import { TaskCap } from "../components/TaskCap";
import { gel } from "../format";
import { reasonLabel, shopName, t } from "../strings";
import { decisionView, itemCount, paymentStatus } from "../view";

// The transcript lives outside the screen, so it survives switching tabs while the agent works.
let turns: ChatTurn[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const setTurns = (change: (list: ChatTurn[]) => ChatTurn[]) => {
  turns = change(turns);
  listeners.forEach((listener) => listener());
};

function chatError(err: unknown): string {
  if (err instanceof ApiError && err.code === "NO_KEY") return t.chat.noKey;
  if (err instanceof ApiError && err.code === "BUSY") return t.chat.busy;
  return errorText(err);
}

async function send(message: string, onDecision: () => void, requestId: string = crypto.randomUUID()) {
  const id = nextId++;
  const update = (change: (turn: ChatTurn) => ChatTurn) => setTurns((list) => list.map((turn) => (turn.id === id ? change(turn) : turn)));
  setTurns((list) => [...list, { id, requestId, message, items: [], state: "running" }]);
  try {
    await api.chat(message, (event) => {
      update((turn) => applyEvent(turn, event));
      if (event.type === "decision") onDecision();
    }, undefined, requestId);
    update(endTurn);
  } catch (err) {
    // Before the stream started (no key, busy): the turn failed. Midway: it was cut off, and a
    // payment it started may still settle, so it isn't called a failure.
    update((turn) =>
      turn.state !== "running"
        ? turn
        : turn.items.length
          ? endTurn(turn)
          : { ...turn, state: "failed", items: [{ kind: "error", text: chatError(err) }] },
    );
  }
}

/** The customer asks the agent to shop; every step and the bank's decision show as they arrive. */
export function ChatScreen({ tick, onChange }: { tick: number; onChange: () => void }) {
  const info = useDemoInfo();
  const suggestion = api.mode === "live" && info && info.model !== "fixture" ? t.chat.milkRequest : t.chat.suggestion;
  const list = useSyncExternalStore(subscribe, () => turns);
  const [text, setText] = useState("");
  const reset = useAction();
  const running = list.some((turn) => turn.state === "running");
  // Payments, to show each decision's amount and where it stands now (an unknown one may settle later).
  // Rules always, for the task cap above the message box.
  const { data } = useLoad(async () => {
    const [payments, rules] = await Promise.all([list.length ? api.listPayments() : Promise.resolve([]), api.listRules().catch(() => [])]);
    return { payments, rules };
  }, tick + list.length);
  const activeRule = data?.rules.find((r) => r.key?.status === "active");
  const end = useRef<HTMLDivElement>(null);
  const shown = list.reduce((n, turn) => n + turn.items.length + 1, 0);

  useEffect(() => {
    if (shown === 0) return;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    end.current?.scrollIntoView({ block: "end", behavior: smooth ? "smooth" : "auto" });
  }, [shown]);

  const submit = () => {
    const message = text.trim();
    if (!message || running) return;
    setText("");
    void send(message, onChange);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const startOver = () =>
    reset.run(async () => {
      try {
        await api.resetChat();
      } catch (err) {
        throw new Error(chatError(err));
      }
      setTurns(() => []);
    });

  return (
    <div className="narrow chat" data-empty={list.length === 0}>
      {list.length === 0 ? (
        <div className="chat-intro">
          <p className="chat-instruction">{t.chat.intro}</p><p className="q-hint">{t.chat.guardrail}</p>
          <button type="button" className="chat-suggestion" onClick={() => setText(suggestion)}>
            <Icon name="cart" size="sm" />
            <span><small>{t.chat.exampleLabel}</small><span>{suggestion}</span></span>
            <Icon name="arrow" size="sm" />
          </button>
        </div>
      ) : (
        <ol className="chat-log" aria-live="polite">
          {list.map((turn) => (
            <Turn key={turn.id} turn={turn} payments={data?.payments ?? []} rules={data?.rules ?? []} repeated={list.some((earlier) => earlier.id < turn.id && !!turn.requestId && earlier.requestId === turn.requestId)} />
          ))}
        </ol>
      )}

      {!!list.at(-1)?.requestId && !running && <Button tone="quiet" onClick={()=>{const last=list.at(-1)!;void send(last.message,onChange,last.requestId);}}>{t.chat.retrySame}</Button>}
      <div className="chat-compose">
        <TaskCap rule={activeRule} onChange={onChange} />
        <label className="q-field">
          <span className="sr-only">{t.chat.label}</span>
          <textarea
            className="q-input"
            rows={2}
            value={text}
            placeholder={t.chat.placeholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
          />
        </label>
        <div className="chat-actions">
          {list.length > 0 && (
            <Button tone="quiet" busy={reset.busy} disabled={running} onClick={startOver}>
              {t.chat.reset}
            </Button>
          )}
          <Button tone="action" icon="send" busy={running} disabled={!text.trim()} onClick={submit}>
            {t.chat.send}
          </Button>
        </div>
        <ErrorText error={reset.error} />
      </div>
      {/* Scrolled to as the transcript grows: past the composer, so it never covers the latest step. */}
      <div ref={end} className="chat-end" />
    </div>
  );
}

function Turn({ turn, payments, rules, repeated }: { turn: ChatTurn; payments: PaymentView[]; rules: RuleView[]; repeated: boolean }) {
  const hasPayment = turn.items.some(item => item.kind === "decision" && payments.some(p => p.id === item.decision.payment_id));
  const historical = turn.items.some(item => item.kind === "decision" && payments.some(p => p.id === item.decision.payment_id && movedOn(item.decision.status, p.state)));
  // The offers sit between the agent's steps and the bank's decision, and fill in as the agent gets each cart.
  const comparison = comparisonOf(turn);
  const steps = turn.items.filter(item => item.kind === "step");
  const rest = turn.items.filter(item => item.kind !== "step" && !(repeated && hasPayment && item.kind === "decision"));
  return (
    <li className="chat-turn">
      <p className="chat-you">
        <span className="sr-only">{t.chat.you}: </span>
        {turn.message}
      </p>
      <div className="chat-agent">
        {repeated && !hasPayment && <p className="chat-replay" role="status"><Icon name="return" size="sm" />{t.chat.replayed}</p>}
        {turn.state !== "running" && steps.length > 0 && <details className="q-disclosure chat-trace"><summary>{t.chat.steps}</summary>{steps.map((item, i) => <Item key={i} item={item} payments={payments} />)}</details>}
        {turn.state === "running" && steps.map((item, i) => <Item key={i} item={item} payments={payments} />)}
        {comparison.offers.length > 0 && <OfferComparison id={`offers-${turn.id}`} comparison={comparison} overLimit={rules[0]?.rule.over_limit} />}
        {rest.map((item, i) => (
          (repeated || historical) && item.kind === "answer" ? <details key={i} className="q-disclosure"><summary>{t.chat.savedAnswer}</summary><Item item={item} payments={payments} /></details> : <Item key={i} item={item} payments={payments} />
        ))}
        {repeated && turn.state === "done" && <RepeatOutcome turn={turn} payments={payments} rules={rules} />}
        {turn.state === "running" && (
          <p className="chat-working" role="status">
            {t.chat.working}
          </p>
        )}
        {turn.state === "cut" && (
          <Notice tone="review" icon="search">
            {t.chat.cut}
          </Notice>
        )}
      </div>
    </li>
  );
}

function Item({ item, payments }: { item: ChatItem; payments: PaymentView[] }) {
  switch (item.kind) {
    case "step":
      return <p className="chat-step">{item.text}</p>;
    case "answer":
      return (
        <p className="chat-answer">
          <span className="sr-only">{t.chat.agent}: </span>
          <AnswerText text={item.text} />
        </p>
      );
    case "error":
      return (
        <Notice tone="negative" icon="alert">
          {item.text}
        </Notice>
      );
    case "decision": {
      const d = item.decision;
      const view = decisionView(d);
      const payment = payments.find((p) => p.id === d.payment_id);
      const now = payment && movedOn(d.status, payment.state) ? paymentStatus(payment) : undefined;
      const shown = payment ? paymentStatus(payment) : view;
      return (
        <section className="chat-decision" data-tone={shown.tone} data-state={payment?.state}>
          <header>
            <span className="chat-decision-icon">
              <Icon name={shown.icon} />
            </span>
            <b>{shown.label}</b>
            {payment && <span className="chat-amount">{gel(payment.amount_tetri)}</span>}
          </header>
          {payment?.shop_id && <p className="chat-shop">{shopName(payment.shop_id)}</p>}
          {payment?.cart && (
            <details className="q-disclosure chat-basket">
              <summary>{t.chat.basketItems(itemCount(payment.cart))}</summary>
              <CartBreakdown cart={payment.cart} />
            </details>
          )}
          {/* A declined payment's note is its first reason, which the list below already names. */}
          {shown.note && !d.reasons.some((r) => reasonLabel(r) === shown.note) && <p>{shown.note}</p>}
          {d.reasons.length > 0 && (
            <ul className="chat-reasons" aria-label={t.chat.why}>
              {d.reasons.map((r) => (
                <li key={r}>{reasonLabel(r)}</li>
              ))}
            </ul>
          )}
          {now && (
            <p className="chat-now">
              {t.chat.originalDecision}: {view.label}
            </p>
          )}
          <p className="chat-links">
            {d.status === "pending_approval" && payment?.state === "pending_approval" && (
              <a href="#approvals">{t.chat.openApprovals}</a>
            )}
            <a href={`#history/${encodeURIComponent(d.payment_id)}`}>{t.chat.openPayment}</a>
          </p>
        </section>
      );
    }
  }
}
