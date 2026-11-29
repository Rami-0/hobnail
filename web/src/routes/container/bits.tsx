// Small pieces of the container page and its tabs: label and value rows,
// and a row that unfolds smoothly (the shared .fold of shell.css).
import { ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../ui/Button.tsx";

/** Label and value rows (the sketch's kv lines). */
export function Pairs({ rows, mono = false }: { rows: readonly (readonly [string, ReactNode])[]; mono?: boolean }) {
  return <dl className={mono ? "kv mono" : "kv"}>{rows.map(([label, value]) => <div className="kv-r" key={label}>
    <dt>{label}</dt><dd>{value}</dd>
  </div>)}</dl>;
}

/** A row that unfolds its body smoothly (the shared .fold). */
export function Fold({ label, startOpen = false, className = "", children }: { label: ReactNode; startOpen?: boolean; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  return <div className={`fold-row ${open ? "open" : ""} ${className}`}>
    <Button variant="ghost" className="fold-h" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="grow">{label}</span><ChevronDownIcon className="chev" aria-hidden="true" />
    </Button>
    <div className="fold" inert={!open}><div>{children}</div></div>
  </div>;
}
