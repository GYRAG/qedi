/** Our own mark: a mountain ridge (ქედი) inside a rounded square. Not a copy of any bank's logo. */
export function Mark() {
  return (
    <svg className="logo__mark" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="10" fill="var(--primary)" />
      <path d="M5 23 L11.5 15.5 L15 19 L19.5 12 L23 16 L27 23 Z" fill="#fff" opacity=".95" />
      <path d="M5 23 L27 23" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" opacity=".55" />
    </svg>
  );
}

export function Logo({ href = "/", light = false }: { href?: string; light?: boolean }) {
  return (
    <a className="logo" href={href} style={light ? { color: "#fff" } : undefined}>
      <Mark />
      <span>ქედი</span>
    </a>
  );
}
