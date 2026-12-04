// One choice out of a few, each explained: a radio group drawn as cards
// (the kind of an alert rule). Native radios, so arrows move the choice and
// Tab leaves the group; the card is the radio's label. A choice with a long
// list of plain values is a Select, an on/off pair a Switch.
import type { ReactNode } from "react";

export interface ChoiceCard {
  value: string;
  label: string;
  hint?: string;
  icon?: ReactNode;
}

export function ChoiceCards({ label, name, value, onChange, options, disabled, error }: {
  label: ReactNode;
  /** The radios' name (a form focuses its first invalid field by name). */
  name: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly ChoiceCard[];
  disabled?: boolean;
  error?: ReactNode;
}) {
  return <fieldset className="picks" disabled={disabled} aria-invalid={error ? true : undefined}>
    <legend>{label}</legend>
    <div className="picks-grid">{options.map((option) => <label key={option.value} className="pick" data-value={option.value}>
      <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
      {option.icon && <span className="pick-ic" aria-hidden="true">{option.icon}</span>}
      <span className="pick-t"><b>{option.label}</b>{option.hint && <small>{option.hint}</small>}</span>
    </label>)}</div>
    {error && <p className="fld-err">{error}</p>}
  </fieldset>;
}
