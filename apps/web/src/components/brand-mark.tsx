export function BrandMark({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/brand-mark.png"
      alt=""
      className={className ? `${className} object-contain` : "object-contain"}
      aria-hidden="true"
    />
  );
}
