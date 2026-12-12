import { skeletonShape } from "./loading.ts";

export function WidgetSkeleton({ view }: { view: string }) {
  const shape = skeletonShape(view);
  const count = shape === "cells" ? 8 : shape === "ribbon" ? 18 : shape === "map" ? 7 : 5;
  return <div className="widget-loading" role="status" aria-busy="true" data-testid="widget-loading">
    <span className="sr">Loading widget…</span>
    <div className="widget-skeleton" data-shape={shape} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => <span key={i}><i /><b /></span>)}
    </div>
  </div>;
}
