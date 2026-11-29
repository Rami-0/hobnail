import { useEffect, useState, useSyncExternalStore } from "react";
import { cssSyntax } from "./cssSyntax.ts";
import { api } from "../../api/session.ts";
import { applyDefaultTheme, currentTheme, isTheme, readTheme, subscribeTheme, THEME_KEY } from "../../app/theme.ts";
import { ThemeCards } from "../../app/ThemeCards.tsx";
import { chooseTheme } from "../../app/ThemeButton.tsx";
import { local } from "../../app/prefs.ts";
import { Button } from "../../ui/Button.tsx";
import { Note } from "../../ui/Note.tsx";
import { Switch } from "../../ui/Switch.tsx";
import { ThemeSelect } from "../../configuration/ThemeSelect.tsx";
import type { DashboardSettings } from "../../api/gen/DashboardSettings.ts";
import { fetchBootstrap } from "../../live/index.ts";
import type { GeneralData } from "./General.tsx";
import { SettingsForm } from "./SettingsForm.tsx";
import { MotionChoice } from "../../app/MotionChoice.tsx";
import { FailureNote, useSettings, type Control, type Failure } from "./shared.tsx";

const fields: Control[] = [{ key: "css", label: "custom.css", format: "code" }];

const retired = {
  "--ctl": "--ctl-border",
  "--border-2": "--ctl-border",
  "--accent-bg": "--accent",
  "--pop": "--shadow-2",
  "--fs-label": "--fs-micro",
};

function CssDetails({ source, cap, dirty }: { source: string; cap: number; dirty: boolean }) {
  const [preview, setPreview] = useState(true);
  useEffect(() => {
    if (!preview || !dirty || typeof CSSStyleSheet.prototype.replaceSync !== "function") return;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(source);
    const savedSheet = document.querySelector<HTMLLinkElement>('link[href^="/custom.css"]');
    if (savedSheet) savedSheet.disabled = true;
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return () => {
      if (savedSheet) savedSheet.disabled = false;
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((item) => item !== sheet);
    };
  }, [source, preview, dirty]);
  const clean = source.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "");
  const sets = (name: string) => new RegExp(`(^|[^\\w-])${name}\\s*:`).test(clean);
  return <>
    <p role="status" aria-live="polite" data-testid="css-syntax">{cssSyntax(source) ? `Check the CSS: ${cssSyntax(source)}` : ""}</p>
    <Switch checked={preview} onChange={setPreview} label="Live preview on this page" />
    <p className="muted">{new TextEncoder().encode(source).length.toLocaleString()} / {cap.toLocaleString()} bytes</p>
    {Object.entries(retired).filter(([old]) => sets(old)).map(([old, next]) =>
      <Note kind="warn" key={old}>Replace <code>{old}</code> with <code>{next}</code>.</Note>)}
    {sets("--glow") && <Note kind="warn">Remove the retired <code>--glow</code> declaration.</Note>}
    {sets("--border") && !sets("--line") && <Note kind="warn">Set <code>--line</code> as well to recolour table rows and dividers.</Note>}
  </>;
}

function cssDetails(input: Record<string, unknown>, dirty: boolean) {
  return <CssDetails source={String(input.css ?? "")} cap={64 * 1024} dirty={dirty} />;
}

export default function Appearance() {
  const theme = useSettings<GeneralData>("general");
  const css = useSettings<{ hash: string; css: string; max_bytes: number }>("appearance");
  const [personal, setPersonal] = useState(() => readTheme(local()));
  const here = useSyncExternalStore(subscribeTheme, currentTheme, currentTheme);
  const [previous, setPrevious] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  const [dashboard, setDashboard] = useState<DashboardSettings>();
  useEffect(() => {
    const controller = new AbortController();
    void api.get<DashboardSettings>("/api/v1/settings", { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.kind === "ok") setDashboard(result.data);
      else setFailure(result);
    });
    return () => controller.abort();
  }, []);
  return <>
    <section className="settings-section set-theme" data-testid="theme-cards">
      <header><h2>Theme</h2><p className="muted">{personal ? "Chosen in this browser; other browsers keep their own." : "This browser follows the default theme until you choose one here."}</p></header>
      <FailureNote failure={failure ?? theme.failure} retry={() => window.location.reload()} />
      {/* This browser's theme: the colours spread from the card pressed. */}
      <ThemeCards label="Theme in this browser" value={here} onPick={(t, from) => { chooseTheme(t, from); setPersonal(t); }} />
      {personal && <div><Button size="sm" variant="ghost" onClick={() => {
        local()?.removeItem?.(THEME_KEY);
        setPersonal(null);
        const fallback = dashboard?.default_theme ?? theme.data?.effective.theme;
        applyDefaultTheme(isTheme(fallback) ? fallback : "auto");
      }}>Use the default here</Button></div>}
      {theme.data && dashboard && <div className="settings-list"><div className="settings-row">
        <div><strong>Default theme</strong><p>New browsers, and browsers that have not chosen, start with this.</p></div>
        <ThemeSelect hideLabel value={dashboard.default_theme}
          fallback={String(theme.data.effective.theme ?? "auto")} disabled={busy}
          onChange={async (value) => {
            setBusy(true);
            const result = await api.request<DashboardSettings>("PATCH", "/api/v1/settings", { body: { default_theme: value } });
            if (result.kind === "ok") {
              setFailure(undefined);
              setDashboard(result.data);
              void fetchBootstrap();
            } else setFailure(result);
            setBusy(false);
          }} />
      </div></div>}
    </section>
    <MotionChoice />
    <FailureNote failure={css.failure} retry={() => { void css.load(); }} />
    {css.data && <>
      <SettingsForm title="Custom CSS" description={`Loads after the app styles on every page. Maximum ${css.data.max_bytes / 1024} KiB.`} path="appearance" fields={fields} renderDetails={cssDetails}
        onSaved={(before) => setPrevious(String(before.css ?? ""))}
        renderActions={(_input, saving, replace) => previous === undefined ? null : <Button disabled={saving} onClick={() => replace({ css: previous })}>Previous version</Button>}
        snapshot={{ hash: css.data.hash, values: { css: css.data.css } }} encode={(values) => ({ css: values.css ?? "" })}
        reload={async () => {
          const result = await css.load();
          if (result.kind === "ok") {
            const sheet = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"][href^="/custom.css"]');
            if (sheet) sheet.href = `/custom.css?v=${result.data.hash}`;
            return { hash: result.data.hash, values: { css: result.data.css } };
          }
        }} wide />
    </>}
  </>;
}
