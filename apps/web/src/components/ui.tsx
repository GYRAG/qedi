// Building blocks on top of the design system (docs/design-system/qedi-system.css): q-button,
// q-status, q-shape, q-dialog and q-money, plus the app's own loading helpers.

import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode, type Ref } from "react";
import { gel, gelParts } from "../format";
import { ApiError, isNotAvailable } from "../api/types";
import { ICONS, type IconName, type ShapeName } from "../icons";
import { reasonLabel, t } from "../strings";
import type { StatusView, Tone } from "../view";

/** The text to show for an error. A route the bank doesn't serve yet reads as "not available yet". */
export function errorText(err: unknown): string {
  if (isNotAvailable(err)) return t.notAvailable;
  if (err instanceof ApiError) {
    const reason = reasonLabel(err.code);
    if (reason !== err.code) return reason;
  }
  // Locally written Georgian guidance can describe a specific recovery action.
  return err instanceof Error && /^[ა-ჰ]/u.test(err.message) ? err.message : t.tryAgain;
}

/** Loads data, reloads whenever `tick` changes, keeps the last good value while reloading. */
export function useLoad<T>(load: () => Promise<T>, tick: number) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let live = true;
    loadRef.current().then(
      (value) => {
        if (!live) return;
        setData(value);
        setError(undefined);
      },
      (err: unknown) => live && setError(errorText(err)),
    );
    return () => {
      live = false;
    };
  }, [tick]);

  return { data, error };
}

/** Runs one action at a time and keeps its error. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(undefined);
    try {
      return await action();
    } catch (err) {
      setError(errorText(err));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run };
}

/** The current time, updated every `ms`, for countdowns. */
export function useNow(ms = 1_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

export function Icon({ name, size }: { name: IconName; size?: "sm" | "lg" }) {
  return (
    <svg className={size ? `icon icon-${size}` : "icon"} viewBox="0 0 24 24" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

export function Shape({ shape, className, style }: { shape: ShapeName; className?: string; style?: CSSProperties }) {
  return <i className={className ? `q-shape ${className}` : "q-shape"} data-shape={shape} aria-hidden="true" style={style} />;
}

/** An icon on an irregular coloured shape: merchants, categories, rule lines. */
export function Glyph({ icon, shape, color, label }: { icon?: IconName; shape: ShapeName; color: string; label?: string }) {
  return (
    <span className="glyph" style={{ "--glyph": color } as CSSProperties}>
      <Shape shape={shape} />
      {icon ? <Icon name={icon} /> : <b aria-hidden="true">{label}</b>}
    </span>
  );
}

export function Chip({ tone = "neutral", icon, children }: { tone?: Tone; icon?: IconName; children: ReactNode }) {
  return (
    <span className="q-status" data-tone={tone === "neutral" ? undefined : tone}>
      {icon && <Icon name={icon} size="sm" />}
      {children}
    </span>
  );
}

/** A payment state: always an icon and a written label, never colour alone. */
export function Status({ status }: { status: StatusView }) {
  return (
    <Chip tone={status.tone} icon={status.icon}>
      {status.label}
    </Chip>
  );
}

/** Money in the display face. The amount is already formatted by gel(). */
export function Money({ children, className }: { children: string; className?: string }) {
  return <span className={className ? `q-money ${className}` : "q-money"}>{children}</span>;
}

/** A large amount: the number in Galio Bold with a smaller ₾ beside it, as in the design system. */
export function BigMoney({ tetri }: { tetri: number }) {
  const { number, sign } = gelParts(tetri);
  return (
    <span className="q-money big-money">
      {number}
      <small>{sign}</small>
    </span>
  );
}

/**
 * A balance that counts to its new figure in 600 ms with an ease-out, never a spring, so it never
 * shows an amount the budget didn't hold (design system, Motion). Reduced motion jumps straight there.
 */
export function CountingMoney({ tetri }: { tetri: number }) {
  const [shown, setShown] = useState(tetri);
  const from = useRef(tetri);

  useEffect(() => {
    const start = from.current;
    from.current = tetri;
    if (start === tetri || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(tetri);
      return;
    }
    const t0 = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - t0) / 600);
      setShown(Math.round(start + (tetri - start) * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [tetri]);

  return (
    <>
      <span aria-hidden="true">
        <BigMoney tetri={shown} />
      </span>
      <span className="sr-only">{gel(tetri)}</span>
    </>
  );
}

type ButtonTone = "ink" | "action" | "quiet" | "danger";

export function Button({
  tone = "ink",
  busy,
  icon,
  children,
  className,
  ...rest
}: { tone?: ButtonTone; busy?: boolean; icon?: IconName; ref?: Ref<HTMLButtonElement> } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={className ? `q-button ${className}` : "q-button"}
      data-tone={tone === "ink" ? undefined : tone}
      {...rest}
      disabled={busy || rest.disabled}
      aria-busy={busy || undefined}
    >
      {busy ? (
        t.working
      ) : (
        <>
          {icon && <Icon name={icon} />}
          {children}
        </>
      )}
    </button>
  );
}

/**
 * A modal dialog (q-dialog). It opens when mounted; Escape, the close button or a click on the
 * backdrop closes it and calls onClose, so the parent can unmount it.
 *
 * The content can set a close warning through `guard`. While one is set, every way of closing
 * (×, Escape, backdrop, the content's own close) first asks "close anyway?" in the dialog.
 */
export function Dialog({
  title,
  label,
  onClose,
  className,
  children,
}: {
  title?: string;
  /** Accessible name when the dialog shows no title of its own. */
  label?: string;
  onClose: () => void;
  className?: string;
  children: (close: () => void, guard: (warning?: string) => void) => ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const warningRef = useRef<string | undefined>(undefined);
  const [warning, setWarning] = useState<string | undefined>(undefined);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const guard = useCallback((next?: string) => {
    warningRef.current = next;
    setWarning(next);
    if (!next) setAsking(false);
  }, []);
  const forceClose = useCallback(() => ref.current?.close(), []);
  const close = useCallback(() => (warningRef.current ? setAsking(true) : ref.current?.close()), []);

  return (
    <dialog
      ref={ref}
      className={className ? `q-dialog ${className}` : "q-dialog"}
      aria-label={title ?? label}
      onClose={onClose}
      // Escape asks first while a warning is set. Cancelling the keydown stops the close request;
      // the cancel handler covers browsers that send it anyway.
      onKeyDown={(e) => {
        if (e.key === "Escape" && warningRef.current) {
          e.preventDefault();
          setAsking(true);
        }
      }}
      onCancel={(e) => {
        if (warningRef.current) {
          e.preventDefault();
          setAsking(true);
        }
      }}
      onClick={(e) => {
        // Only a click on the backdrop closes it. The dialog's own padding is the dialog element
        // too, so check the point is outside its box: a stray click must not lose a shown secret.
        if (e.target !== e.currentTarget) return;
        const box = e.currentTarget.getBoundingClientRect();
        const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
        if (!inside) close();
      }}
    >
      <button type="button" className="close" aria-label={t.close} onClick={close}>
        <Icon name="cross" />
      </button>
      {title && <h2 className="dialog-title">{title}</h2>}
      {asking && warning && (
        <div className="confirm q-rise" role="alert">
          <p>{warning}</p>
          <div className="row-actions">
            <Button tone="danger" className="solid" onClick={forceClose}>
              {t.closeAnyway}
            </Button>
            <Button tone="quiet" autoFocus onClick={() => setAsking(false)}>
              {t.stay}
            </Button>
          </div>
        </div>
      )}
      {children(close, guard)}
    </dialog>
  );
}

export function Facts({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="facts">
      {rows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Notice({ tone = "neutral", icon, children }: { tone?: Tone; icon?: IconName; children: ReactNode }) {
  return (
    <div className="notice q-rise" data-tone={tone} role="status">
      {icon && <Icon name={icon} />}
      <div>{children}</div>
    </div>
  );
}

export function ErrorText({ error }: { error?: string }) {
  if (error === t.notAvailable) return <Unavailable />;
  return error ? (
    <p className="q-error error" role="alert">
      {t.error(error)}
    </p>
  ) : null;
}

/** A part of the app the bank doesn't serve yet: said plainly, never shown as empty data. */
export function Unavailable() {
  return (
    <p className="q-hint unavailable" role="status">
      <Icon name="clock" size="sm" />
      {t.notAvailable}
    </p>
  );
}

export function Loading() {
  return <p className="loading">{t.loading}</p>;
}

export function Empty({ shape, color, children }: { shape: ShapeName; color: string; children: ReactNode }) {
  return (
    <div className="empty">
      <Shape shape={shape} className="q-pop" style={{ color }} />
      <p>{children}</p>
    </div>
  );
}

/** An inline "are you sure?" step: shows the warning and two buttons in place of the trigger. */
export function Confirm({
  trigger,
  warning,
  confirmLabel,
  onConfirm,
  busy,
}: {
  trigger: string;
  warning: string;
  confirmLabel: string;
  onConfirm: () => void;
  busy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button tone="quiet" onClick={() => setOpen(true)}>
        {trigger}
      </Button>
    );
  }
  return (
    <div className="confirm q-rise">
      <p>{warning}</p>
      <div className="row-actions">
        <Button
          tone="danger"
          busy={busy}
          onClick={() => {
            onConfirm();
            setOpen(false);
          }}
        >
          {confirmLabel}
        </Button>
        <Button tone="quiet" onClick={() => setOpen(false)}>
          {t.cancel}
        </Button>
      </div>
    </div>
  );
}
