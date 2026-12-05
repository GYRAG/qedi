import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Ban, Check, CircleAlert, X } from "lucide-react";

type ToastTone = "ok" | "ask" | "no";
interface ToastItem { id: number; tone: ToastTone; text: string }
interface ToastApi { show: (text: string, tone?: ToastTone) => void }

const Ctx = createContext<ToastApi>({ show: () => {} });
export const useToast = () => useContext(Ctx);

const LIFETIME_MS = 4000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);

  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);

  const show = useCallback((text: string, tone: ToastTone = "ok") => {
    const id = ++seq.current;
    setItems((xs) => [...xs.slice(-2), { id, tone, text }]);
    setTimeout(() => dismiss(id), LIFETIME_MS);
  }, [dismiss]);

  const api = useMemo(() => ({ show }), [show]);

  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="toasts toasts--top" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast toast--${t.tone}`} role="status">
            {t.tone === "ok" ? <Check aria-hidden="true" /> : t.tone === "ask" ? <CircleAlert aria-hidden="true" /> : <Ban aria-hidden="true" />}
            <span className="toast__text">{t.text}</span>
            <button type="button" className="toast__close" onClick={() => dismiss(t.id)} aria-label="დახურვა"><X size={16} aria-hidden="true" /></button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
