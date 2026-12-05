import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

const FOCUSABLE = 'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

/**
 * Bottom sheet on mobile, centered dialog on desktop (CSS decides which).
 * Focus moves inside on open, Tab cycles within (focus trap), Esc closes, focus returns to the opener.
 */
export function Sheet({ open, onClose, title, variant = "sheet", children, dismissible = true }: {
  open: boolean; onClose: () => void; title: string; variant?: "sheet" | "dialog"; children: ReactNode; dismissible?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Keep the latest onClose without re-running the open effect (parents pass a new arrow on every render).
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const root = panel.current;
    root?.focus(); // the panel itself; the first Tab then lands on the first control inside

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dismissible) { e.preventDefault(); closeRef.current(); return; }
      if (e.key !== "Tab" || !root) return;
      const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const a = items[0], z = items[items.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      opener?.focus?.();
    };
  }, [open, dismissible]);

  if (!open) return null;
  return (
    <div className={`overlay${variant === "dialog" ? " dialog-overlay" : ""}`} onMouseDown={(e) => { if (dismissible && e.target === e.currentTarget) onClose(); }}>
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId} className={`sheet${variant === "dialog" ? " dialog" : ""}`}>
        <div className="sheet__grip" aria-hidden="true" />
        <div className="sheet__head">
          <h2 id={titleId} style={{ fontSize: "var(--fs-lg)" }}>{title}</h2>
          {dismissible && (
            <button type="button" className="sheet__close" onClick={onClose} aria-label="დახურვა">
              <X aria-hidden="true" />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
