import type { ReactNode } from "react";

/** A rule condition (static) or a filter/quick prompt (pressable). */
export function Chip({ children, icon, pressed, onClick }: { children: ReactNode; icon?: ReactNode; pressed?: boolean; onClick?: () => void }) {
  if (!onClick) return <span className="chip chip--static">{icon}{children}</span>;
  return (
    <button type="button" className="chip" aria-pressed={pressed ?? false} onClick={onClick}>
      {icon}
      {children}
    </button>
  );
}
