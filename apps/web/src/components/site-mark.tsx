/**
 * The site mark: the same original coin-chart artwork as the favicon
 * (`apps/web/src/app/icon.svg`), inlined so the header and the browser
 * tab show one consistent logo. Keep the geometry and colors in sync
 * with icon.svg if the mark ever changes.
 */
export function SiteMark({
  className = "size-6 shrink-0",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      aria-hidden
      focusable="false"
      data-testid="site-mark"
    >
      <rect width="64" height="64" rx="14" fill="#20242e" />
      <circle cx="32" cy="32" r="19" fill="#e8b33d" />
      <circle
        cx="32"
        cy="32"
        r="15.5"
        fill="none"
        stroke="#b97f16"
        strokeWidth="2"
      />
      <polyline
        points="23,39 29,32 33,35 41,25"
        fill="none"
        stroke="#20242e"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
