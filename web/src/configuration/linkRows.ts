import { hasControl, linkUrl } from "../boards/linkUrl.ts";

export type LinkRow = { name: string; url: string; icon: string; raw?: string };
export const linkLines = (value: unknown): string[] => Array.isArray(value) ? value.map(String) : String(value ?? "").split("\n").filter(Boolean);
export function readLinks(value: unknown): LinkRow[] {
  return linkLines(value).map((raw) => {
    const [name = "", url = "", ...icons] = raw.split("|").map((part) => part.trim());
    return { name, url, icon: icons.join("|"), raw };
  });
}
export function writeLinks(rows: LinkRow[]): string[] {
  return rows.map((row) => row.raw ?? `${row.name.trim()} | ${linkUrl(row.url) ?? row.url.trim()}${row.icon.trim() ? ` | ${row.icon.trim()}` : ""}`);
}
export function linkErrors(rows: LinkRow[]): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!rows.length || rows.length > 16) errors.links = "Add from 1 to 16 links.";
  rows.forEach((row, index) => {
    const prefix = `links.${index}.`;
    if (!row.name.trim() || new TextEncoder().encode(row.name.trim()).length > 80 || (row.name.includes("|") || hasControl(row.name))) errors[`${prefix}name`] = "Enter a name up to 80 bytes, without pipes or control characters.";
    if (!linkUrl(row.url) || new TextEncoder().encode(linkUrl(row.url) ?? row.url).length > 960) errors[`${prefix}url`] = "Enter an HTTP or HTTPS address without credentials (up to 960 bytes).";
    if (row.icon && !/^[a-zA-Z0-9_-]{1,96}$/.test(row.icon)) errors[`${prefix}icon`] = "Use an icon name up to 96 characters, with letters, digits, underscores or hyphens.";
  });
  return errors;
}
export function moveLink<T>(rows: T[], index: number, offset: number): T[] {
  const next = [...rows];
  const target = index + offset;
  if (index < 0 || target < 0 || index >= next.length || target >= next.length) return next;
  const [row] = next.splice(index, 1);
  if (row !== undefined) next.splice(target, 0, row);
  return next;
}
