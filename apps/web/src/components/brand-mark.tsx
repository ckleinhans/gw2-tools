export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#171717" />
      <path
        fill="#dc2626"
        d="M47 12c-3 5-7 8-12 10l7 3-9 2c-5 1-9 5-10 10l-6-4c1 8 6 14 14 16-3 2-7 2-11 0 5 5 13 6 20 2 8-4 12-13 10-22l6-5-8 1c1-4 1-8-1-13z"
      />
      <circle cx="35" cy="27" r="2.4" fill="#171717" />
      <path fill="#f5f5f5" d="M24 42c5 3 11 3 16-1-4 6-12 8-18 4z" />
    </svg>
  );
}
