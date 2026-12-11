/**
 * Three bars of equal area — 3×16, 6×8, 12×4 — standing on one baseline:
 * the same dollars, spread over very different stretches of time.
 */
export function LogoMark({ size = 26 }: { size?: number }) {
  return (
    <svg className="logo-mark" width={size * (28 / 22)} height={size} viewBox="0 0 28 22" aria-hidden="true">
      <rect x="1" y="3" width="3" height="16" className="logo-accent" />
      <rect x="6" y="11" width="6" height="8" />
      <rect x="14" y="15" width="12" height="4" />
      <rect x="0" y="20.25" width="28" height="0.75" className="logo-base" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <LogoMark />
      <span className="wordmark-text">Dollar<em>Bars</em></span>
    </span>
  );
}
