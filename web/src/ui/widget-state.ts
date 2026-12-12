import type { WidgetView } from "../api/gen/WidgetView.ts";

export const widgetFailed = (status: string) => status === "error" || status === "bad" || status === "stale";

export function widgetFreshness(widget: Pick<WidgetView, "status" | "last_good_at" | "fetched_at">): { label: string; at: number } | null {
  if (widgetFailed(widget.status) && widget.last_good_at !== null) return { label: "Last success", at: widget.last_good_at };
  return widget.fetched_at === null ? null : { label: widgetFailed(widget.status) ? "Last attempt" : "Updated", at: widget.fetched_at };
}
