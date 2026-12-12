import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/Button.tsx";
import { Field, TextInput } from "../ui/Field.tsx";
import { linkErrors, moveLink, readLinks, writeLinks, type LinkRow } from "./linkRows.ts";

import "./linkRows.css";

const NO_ERRORS: Record<string, string> = {};

export function LinkRows({ id, value, errors: remote = NO_ERRORS, onChange }: { id: string; value: unknown; errors?: Record<string, string>; onChange: (value: string) => void }) {
  const sequence = useRef(16);
  const make = (row: LinkRow) => ({ ...row, key: sequence.current++ });
  const [rows, setRows] = useState(() => readLinks(value).map((row, key) => Object.assign(row, { key })));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [announcement, announce] = useState("");
  const focus = (key: number, field = "name") => window.setTimeout(() => document.getElementById(`${id}-${key}-${field}`)?.focus(), 0);
  const shownErrors = { ...remote, ...errors };
  useEffect(() => {
    const first = Object.keys(remote).find((key) => key.startsWith("links."));
    if (!first) return;
    const [, index, field] = first.split(".");
    document.getElementById(id)?.querySelector<HTMLInputElement>(`[data-link-index="${Number(index)}"] input[id$="-${field}"]`)?.focus();
  }, [remote, id]);
  const move = (index: number, offset: number) => {
    setRows(moveLink(rows, index, offset));
    setErrors({});
    announce(`Link ${index + 1} moved to position ${index + offset + 1}.`);
  };
  return <fieldset id={id} className="link-editor" data-testid="link-rows">
    <legend>Links</legend>
    <p className="inspector-hint">Add up to 16 links. Use Move up and Move down to reorder, then Apply links.</p>
    {rows.map((row, index) => <div className="link-editor-row" data-link-index={index} key={row.key}>
      <strong>Link {index + 1}</strong>
      {(["name", "url", "icon"] as const).map((field) => <Field key={field} id={`${id}-${row.key}-${field}`} label={{ name: "Name", url: "URL", icon: "Icon (optional)" }[field]} error={shownErrors[`links.${index}.${field}`]}>
        <TextInput value={row[field]} placeholder={field === "url" ? "router.example.lan:8080" : field === "icon" ? "bookmark" : undefined}
          onChange={(event) => setRows(rows.map((entry) => entry.key === row.key ? { ...entry, [field]: event.target.value, raw: undefined } : entry))} />
      </Field>)}
      <div className="link-editor-actions">
        <Button aria-label={`Move link ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)}>↑</Button>
        <Button aria-label={`Move link ${index + 1} down`} disabled={index === rows.length - 1} onClick={() => move(index, 1)}>↓</Button>
        <Button aria-label={`Remove link ${index + 1}`} onClick={() => { setRows(rows.filter((entry) => entry.key !== row.key)); setErrors({}); const target = rows[index + 1] ?? rows[index - 1]; if (target) focus(target.key); }}>Remove</Button>
      </div>
    </div>)}
    {shownErrors.links && <p className="field-error" role="alert">{shownErrors.links}</p>}
    <div className="link-editor-actions">
      <Button disabled={rows.length >= 16} onClick={() => { const row = make({ name: "", url: "", icon: "" }); setRows([...rows, row]); focus(row.key); }}>Add link</Button>
      <Button onClick={() => {
        const next = linkErrors(rows);
        setErrors(next);
        const first = Object.keys(next)[0];
        if (first) { const [, index, field] = first.split("."); const row = rows[Number(index)]; if (row) focus(row.key, field); return; }
        onChange(writeLinks(rows).join("\n")); announce("Links applied.");
      }}>Apply links</Button>
    </div>
    <span className="sr" role="status">{announcement}</span>
  </fieldset>;
}
