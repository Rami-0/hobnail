import type { CSSProperties, ReactNode } from "react";
import type { Widget } from "../api/gen/Widget.ts";
import { Badge } from "./Badge.tsx";
import { brandColor } from "./brand.ts";
import { ServiceIcon } from "./ServiceIcon.tsx";
import { StructuredWidget } from "./StructuredWidget.ts";

/** "4 × 2": a widget's default board size in grid units. */
export function sizeLabel(widget: Pick<Widget, "default_size">): string | null {
  const size = widget.default_size;
  return size ? `${size.w} × ${size.h}` : null;
}

/** A gallery card: the widget framed like a board tile. `live` is the real
 * widget with this host's data (Hobnail's own, a clock); without it the
 * real renderer draws the server's example data, marked as an example. */
export function WidgetPreview({ widget, icon, color, title, children, compact = false, live, onBoard = false, previewLabel }: {
  widget: Widget; icon: string; color: string; title: string; children?: ReactNode; compact?: boolean; live?: ReactNode; onBoard?: boolean; previewLabel?: string;
}) {
  const brand = brandColor(color);
  const size = sizeLabel(widget);
  return <article className="widget-preview" data-compact={compact ? "" : undefined} data-live={live && previewLabel !== "Connected" ? "" : undefined} style={brand ? { "--brand": brand } as CSSProperties : undefined}>
    <div className="widget-preview-frame" aria-hidden="true" inert>
      <header className="widget-preview-head">
        <ServiceIcon className="service-icon widget-preview-icon" name={icon} title={title} enabled={false} tint />
        {title !== widget.name && <strong>{title}</strong>}
        {!live && widget.sample.kind === "detail" && widget.sample.aside && <span className="tile-aside num">{widget.sample.aside}</span>}
        <span className="widget-preview-example">{previewLabel ?? (live ? "Live" : "Example")}</span>
      </header>
      {live ?? <div className="widget-content" data-brand={brand ? "" : undefined}><StructuredWidget body={widget.sample} /></div>}
    </div>
    <div className="widget-preview-meta">
      <div className="widget-preview-title">
        <strong className="widget-preview-name">{widget.name}</strong>
        {onBoard ? <Badge variant="secondary">On this board</Badge> : widget.recommended && <Badge variant="secondary">Recommended</Badge>}
        {size && <span className="widget-preview-size" title="Default size on a board (columns × rows)">{size}</span>}
      </div>
      <p>{widget.description}</p>
      {children}
    </div>
  </article>;
}
