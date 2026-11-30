import { Button } from "../../ui/Button.tsx";
import { toggleLayer, useLayersOff } from "../../ui/chartLayers.ts";

/**
 * The chart layers as chips in a page's range bar (container, Host,
 * History): every chart on the page follows them (ui/chartLayers.ts), so
 * the charts draw no toggles of their own. `yesterday`, when given, is the
 * History page's comparison: pressed while yesterday's line is fetched and
 * shown; pressing it fetches it (and shows the layer) or drops it.
 */
export function LayerChips({ band, yesterday }: { band: boolean; yesterday?: { on: boolean; disabled: boolean; set: (on: boolean) => void } }) {
  const off = useLayersOff();
  const cmp = !!yesterday?.on && !off.includes("cmp");
  return <div className="chips" role="group" aria-label="Chart layers">
    <Button className="chip" aria-pressed={!off.includes("avg")} onClick={() => toggleLayer("avg")}><i className="lg-swatch avg" aria-hidden="true" />Average</Button>
    {band && <Button className="chip" aria-pressed={!off.includes("max")} onClick={() => toggleLayer("max")}><i className="lg-swatch max" aria-hidden="true" />Max</Button>}
    {yesterday && <Button className="chip" aria-pressed={cmp} disabled={yesterday.disabled && !cmp}
      title={yesterday.disabled ? "Only for windows of a day or less" : undefined}
      onClick={() => {
        if (cmp) { yesterday.set(false); return; }
        if (off.includes("cmp")) toggleLayer("cmp");
        if (!yesterday.on) yesterday.set(true);
      }}><i className="lg-swatch cmp" aria-hidden="true" />Yesterday</Button>}
  </div>;
}
