import { normalizeCodeInput } from "@fuelos/core";
import { useEffect, useId, useRef, type InputHTMLAttributes } from "react";
import { cx } from "./cx";

export type CodeInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "dir" | "value" | "onChange" | "onPaste"> & {
  label: string;
  value: string;
  /** Receives the field's value already normalized by normalizeCodeInput (@fuelos/core): Arabic-Indic
   * digits converted to Latin, everything else stripped, capped at 6 — typing or pasting "١٢٣ ٤٥٦"
   * lands as "123456". */
  onChange: (digits: string) => void;
  /** Fires once, the moment the field reaches 6 digits — the code screen submits itself at 6 digits. */
  onComplete?: (code: string) => void;
  error?: string;
  helper?: string;
};

/**
 * The two-step verification code field (docs/superpowers/specs/2026-12-25-two-step-verification-design.md):
 * one field for 6 digits, inputMode="numeric", autoComplete="one-time-code", LTR, accepts Arabic digits
 * and pasted spaces, submits itself at 6 digits. Never logs its value — this component only ever reads
 * `value` back from its own `onChange`, never from a side channel.
 */
export function CodeInput({ label, value, onChange, onComplete, error, helper, className, id, disabled, ...rest }: CodeInputProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const noteId = `${fieldId}-note`;
  const note = error ?? helper;
  const firedFor = useRef<string | null>(null);

  useEffect(() => {
    if (value.length === 6 && firedFor.current !== value) {
      firedFor.current = value;
      onComplete?.(value);
    }
    if (value.length < 6) firedFor.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fires only when `value` itself changes
  }, [value]);

  return (
    <div className={cx("flex flex-col gap-1", className)}>
      <label htmlFor={fieldId} className="text-label-12 text-text-secondary">{label}</label>
      <input
        id={fieldId}
        type="text"
        dir="ltr"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(normalizeCodeInput(e.target.value))}
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? noteId : undefined}
        className={cx(
          "h-14 rounded-md border bg-surface-card px-4 text-center text-number-l-24 tracking-[0.5em] text-text-primary outline-none",
          "focus:border-brand-primary focus:ring-2 focus:ring-brand-primary-50",
          error ? "border-status-danger" : "border-border-strong",
          disabled && "bg-surface-muted text-text-muted",
        )}
        {...rest}
      />
      {note && (
        <p id={noteId} className={cx("text-body-small-12", error ? "text-status-danger-700" : "text-text-secondary")}>
          {note}
        </p>
      )}
    </div>
  );
}
