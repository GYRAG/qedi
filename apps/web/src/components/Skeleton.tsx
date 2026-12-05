/** Loading placeholders: shape-matched blocks, never a spinner over the whole page. */
export function Skeleton({ w = "100%", h = 16, round }: { w?: string | number; h?: number; round?: boolean }) {
  return <span className="skeleton" aria-hidden="true" style={{ width: w, height: h, borderRadius: round ? 999 : undefined }} />;
}

export function SkeletonLines({ rows = 3 }: { rows?: number }) {
  return (
    <div className="skeleton-stack" role="status" aria-label="იტვირთება">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} h={i === 0 ? 22 : 16} w={i === rows - 1 ? "60%" : "100%"} />)}
    </div>
  );
}
