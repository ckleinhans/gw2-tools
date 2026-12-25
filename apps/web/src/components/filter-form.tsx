import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Standard filter/calculator fields. Server pages use them uncontrolled
 * inside FilterForm (GET form, shareable URLs, field names are the URL
 * params); calculators use the same fields controlled via value +
 * onChange. Customize through label/id/name/default/options and the
 * className (wrapper) / inputClassName props.
 */

export const selectClassName =
  "h-11 max-w-full rounded-md border border-input bg-background px-2 text-base sm:h-9 sm:text-sm";

export function FilterForm({
  action,
  label,
  submitLabel = "Apply",
  className,
  children,
}: {
  action?: string | undefined;
  label?: string | undefined;
  submitLabel?: string | undefined;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <form
      method="get"
      action={action}
      role="search"
      aria-label={label}
      className={cn(
        "flex flex-wrap items-end gap-x-2 gap-y-3 sm:gap-2",
        className,
      )}
    >
      {children}
      <Button type="submit" className="w-full sm:w-auto">
        {submitLabel}
      </Button>
    </form>
  );
}

export function FilterField({
  label,
  htmlFor,
  children,
  className,
  hint,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
  className?: string | undefined;
  hint?: string | undefined;
}) {
  return (
    <div className={cn("min-w-0 max-w-full", className)}>
      <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && (
        <p className="mt-1 max-w-44 text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

export type SelectOption = { value: string; label: string };

export function SelectField({
  label,
  id,
  name,
  defaultValue,
  value,
  onChange,
  options,
  className,
  selectClassName: selectClass,
  hint,
}: {
  label: string;
  id: string;
  name?: string | undefined;
  defaultValue?: string | undefined;
  value?: string | undefined;
  onChange?: ((value: string) => void) | undefined;
  options: readonly SelectOption[];
  className?: string | undefined;
  selectClassName?: string | undefined;
  hint?: string | undefined;
}) {
  return (
    <FilterField label={label} htmlFor={id} className={className} hint={hint}>
      <select
        id={id}
        name={name}
        defaultValue={defaultValue}
        value={value}
        onChange={
          onChange ? (event) => onChange(event.target.value) : undefined
        }
        className={cn(selectClassName, selectClass)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FilterField>
  );
}

type NumberFieldProps = {
  label: string;
  id: string;
  name?: string | undefined;
  defaultValue?: string | number | undefined;
  value?: string | number | undefined;
  onChange?: ((value: string) => void) | undefined;
  min?: number | undefined;
  max?: number | undefined;
  step?: string | number | undefined;
  placeholder?: string | undefined;
  className?: string | undefined;
  inputClassName?: string | undefined;
  hint?: string | undefined;
  suffix?: ReactNode | undefined;
};

export function NumberField({
  label,
  id,
  name,
  defaultValue,
  value,
  onChange,
  min,
  max,
  step,
  placeholder,
  className,
  inputClassName,
  hint,
  suffix,
}: NumberFieldProps) {
  const input = (
    <Input
      id={id}
      name={name}
      type="number"
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      defaultValue={defaultValue}
      value={value}
      onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      className={inputClassName}
    />
  );
  return (
    <FilterField label={label} htmlFor={id} className={className} hint={hint}>
      {suffix ? (
        <div className="flex items-center gap-2">
          {input}
          {suffix}
        </div>
      ) : (
        input
      )}
    </FilterField>
  );
}

/** NumberField for a gold amount: non-negative, fractional, w-36. */
export function GoldField(props: NumberFieldProps) {
  return <NumberField min={0} step="any" inputClassName="w-36" {...props} />;
}

export function TextField({
  label,
  id,
  name,
  type = "text",
  defaultValue,
  value,
  onChange,
  placeholder,
  maxLength,
  autoComplete,
  className,
  inputClassName,
  hint,
}: {
  label: string;
  id: string;
  name?: string | undefined;
  type?: "text" | "search" | undefined;
  defaultValue?: string | undefined;
  value?: string | undefined;
  onChange?: ((value: string) => void) | undefined;
  placeholder?: string | undefined;
  maxLength?: number | undefined;
  autoComplete?: string | undefined;
  className?: string | undefined;
  inputClassName?: string | undefined;
  hint?: string | undefined;
}) {
  return (
    <FilterField label={label} htmlFor={id} className={className} hint={hint}>
      <Input
        id={id}
        name={name}
        type={type}
        defaultValue={defaultValue}
        value={value}
        onChange={
          onChange ? (event) => onChange(event.target.value) : undefined
        }
        placeholder={placeholder}
        maxLength={maxLength}
        autoComplete={autoComplete}
        className={inputClassName}
      />
    </FilterField>
  );
}

/**
 * Checkbox with a hidden false twin, so unchecking still submits the
 * param (name=false) instead of dropping it. hiddenValue={false} opts
 * out where the URL should stay clean; controlled use (checked +
 * onChange, no name) submits nothing.
 */
export function CheckboxField({
  name,
  label,
  defaultChecked,
  checked,
  onChange,
  disabled,
  hiddenValue = true,
  className,
}: {
  name?: string | undefined;
  label: ReactNode;
  defaultChecked?: boolean | undefined;
  checked?: boolean | undefined;
  onChange?: ((checked: boolean) => void) | undefined;
  disabled?: boolean | undefined;
  hiddenValue?: boolean | undefined;
  className?: string | undefined;
}) {
  return (
    <label
      className={cn(
        "flex min-h-11 cursor-pointer items-center gap-2 pr-2 text-sm sm:h-9 sm:min-h-0",
        className,
      )}
    >
      {name && hiddenValue && <input type="hidden" name={name} value="false" />}
      <input
        type="checkbox"
        name={name}
        value="true"
        defaultChecked={defaultChecked}
        checked={checked}
        disabled={disabled}
        onChange={
          onChange ? (event) => onChange(event.target.checked) : undefined
        }
        className="size-5 shrink-0 accent-primary sm:size-4"
      />
      {label}
    </label>
  );
}
