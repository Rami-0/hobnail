// Keyboard shortcuts. On macOS, display ⌘ instead of Ctrl.
import type { ReactNode } from "react";

import { useBootstrap } from "../live/index.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { pageFilter } from "./page-filter.ts";
import { LOG_KEYS, modName } from "./keys.ts";

function Row({ k, children }: { k: string[]; children: ReactNode }) {
  return (
    <div className="kr">
      <dt>
        {k.map((x, i) => (
          // A key may repeat in a chord; position is its identity.
          // eslint-disable-next-line react/no-array-index-key
          <kbd key={i}>{x}</kbd>
        ))}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Shortcuts({ open, onClose }: { open: boolean; onClose: () => void }) {
  const boot = useBootstrap();
  const scoped = boot?.scoped;
  const mod = modName(navigator.platform || navigator.userAgent);
  const f = open ? pageFilter() : null;
  return (
    <Dialog open={open} title="Keyboard shortcuts" onClose={onClose} testId="shortcuts" className="keys">
      <h3 className="keys-h">Everywhere</h3>
      <dl className="keys-l">
        <Row k={[mod, "K"]}>Search and commands</Row>
        <Row k={["/"]}>
          {f ? `This page's filter: “${f.placeholder || f.getAttribute("aria-label") || "Filter"}”` : "Search and commands"}
        </Row>
        <Row k={["?"]}>This list</Row>
        <Row k={["Esc"]}>Close; with nothing open, leave wall mode</Row>
        <Row k={[mod, "↵"]}>Save, in a dialog</Row>
      </dl>
      <h3 className="keys-h">Go to, press g first</h3>
      <dl className="keys-l">
        {!scoped && <Row k={["g", "o"]}>Home</Row>}
        <Row k={["g", "c"]}>Containers</Row>
        <Row k={["g", "l"]}>Logs</Row>
        {!scoped && <>
        <Row k={["g", "h"]}>Host</Row>
        <Row k={["g", "y"]}>History</Row>
        <Row k={["g", "a"]}>Alerts</Row>
        </>}
        {(boot?.role !== "viewer") && <Row k={["g", "s"]}>Settings</Row>}
      </dl>
      <h3 className="keys-h">Palette</h3>
      <dl className="keys-l">
        <Row k={["↑ / ↓"]}>Move through palette results</Row>
        <Row k={["Home / End"]}>First or last palette result</Row>
        <Row k={["Page Up / Down"]}>Move eight results in the palette</Row>
        <Row k={["↵"]}>Run the selected palette result</Row>
      </dl>
      <h3 className="keys-h">Lists and logs</h3>
      <dl className="keys-l">
        <Row k={["j"]}>Next row that opens something</Row>
        <Row k={["k"]}>Previous row</Row>
        <Row k={["↵"]}>Open the row</Row>
        <Row k={["l"]}>Logs of the focused or open container</Row>
        {LOG_KEYS.map((binding) => <Row key={binding.description} k={binding.keys}>{binding.description}</Row>)}
      </dl>
      <h3 className="keys-h">Boards</h3>
      <dl className="keys-l">
        <Row k={["w"]}>Wall mode on or off: the board alone, full screen</Row>
      </dl>
      <h3 className="keys-h">Board editor</h3>
      <dl className="keys-l">
        <Row k={["Alt", "↑ / ↓"]}>Move an item within its section</Row>
        <Row k={["Alt", "← / →"]}>Move an item between sections</Row>
        <Row k={["Shift", "arrows"]}>Resize width or rows on a focused Move or Resize control</Row>
      </dl>
      <h3 className="keys-h">Sidebar, menus and tabs</h3>
      <dl className="keys-l">
        <Row k={["↓ / ↵"]}>Move to or open the first sidebar filter result</Row>
        <Row k={["↑ / ↓"]}>Move through the tree or an open menu</Row>
        <Row k={["← / →", "Home / End"]}>Move between detail tabs</Row>
        <Row k={["Home / End"]}>First or last menu item</Row>
      </dl>
    </Dialog>
  );
}
