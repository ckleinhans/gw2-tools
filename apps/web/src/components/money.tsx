import { moneyParts } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Gold/silver/copper display. Higher units appear only when non-zero;
 * lower units zero-pad when a higher unit is shown ("1g 02s 03c").
 * Plain text is exposed via aria-label/title for screen readers and
 * copy-paste contexts. ProfitMoney is the signed variant: positive
 * green, negative red, for profit/change columns.
 */
export function Money({
  copper,
  className,
}: {
  copper: number | null | undefined;
  className?: string;
}) {
  return <MoneyText copper={copper} className={className} />;
}

export function ProfitMoney({
  copper,
  className,
}: {
  copper: number | null | undefined;
  className?: string;
}) {
  return <MoneyText copper={copper} className={className} signed />;
}

function MoneyText({
  copper,
  className,
  signed = false,
}: {
  copper: number | null | undefined;
  className?: string | undefined;
  signed?: boolean;
}) {
  if (copper === null || copper === undefined) {
    return <span className={cn("text-muted-foreground", className)}>—</span>;
  }
  const parts = moneyParts(copper);
  const pad = (value: number, needed: boolean) =>
    needed && value < 10 ? `0${value}` : `${value}`;
  const showSilver = parts.gold > 0 || parts.silver > 0;
  return (
    <span
      className={cn(
        "whitespace-nowrap tabular-nums",
        signed && copper > 0 && "text-profit",
        signed && copper < 0 && "text-loss",
        className,
      )}
      aria-label={parts.text}
      title={parts.text}
    >
      {parts.negative ? "-" : ""}
      {parts.gold > 0 && (
        <>
          <span>{parts.gold}</span>
          <span className="text-coin-gold">g</span>{" "}
        </>
      )}
      {showSilver && (
        <>
          <span>{pad(parts.silver, parts.gold > 0)}</span>
          <span className="text-coin-silver">s</span>{" "}
        </>
      )}
      <span>{pad(parts.copper, showSilver)}</span>
      <span className="text-coin-copper">c</span>
    </span>
  );
}
