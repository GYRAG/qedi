import type { ReactNode } from "react";

/** A phone shell for the landing hero. The screen inside is a real component, not a picture. */
export function PhoneFrame({ children, caption }: { children: ReactNode; caption?: string }) {
  return (
    <div className="phone" role="region" aria-label={caption ?? "აპლიკაციის ეკრანი"}>
      <div className="phone__screen">
        {children}
      </div>
    </div>
  );
}
