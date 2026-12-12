// Menu (DESIGN.md §11.9): a button
// that opens a list of actions under it. Opening focuses the first item;
// Up/Down/Home/End move; Esc closes and returns focus to the button; Tab, a
// click outside or choosing an item closes it.
import { Fragment, useEffect, useRef } from "react";
import { Menu as SdkMenu, MenuContent, MenuItem as SdkMenuItem, MenuSeparator, MenuTrigger } from "@ui-sdk/react/menu";

import type { MenuProps } from "./Menu.tsx";

export default function MenuImpl({ label, trigger, items, header, testId, triggerClassName, align = "end", wide = false }: MenuProps) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const menu = root.current?.querySelector<HTMLElement>('[role="menu"]');
      // The SDK may already have focused an item and handled a key before
      // this frame. Do not undo that keyboard navigation.
      if (menu && !menu.contains(document.activeElement)) menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div ref={root} className="menu-wrap">
      <SdkMenu defaultOpen>
        <MenuTrigger type="button" className={triggerClassName ?? "icon-btn"}
          aria-label={label} title={label} data-testid={testId}>
          {trigger}
        </MenuTrigger>
        <MenuContent className={`menu-body ${align}${wide ? " wide" : ""}`} aria-label={label} align={align} sideOffset={6}>
          {header && <div className="menu-who">{header}</div>}
          {items.map((it, i) => (
            // Items are a fixed list for each menu.
            // eslint-disable-next-line react/no-array-index-key
            <Fragment key={i}>
              {it.separator && <MenuSeparator className="separator" />}
              <SdkMenuItem value={String(i)} className={it.danger ? "menu-item danger" : "menu-item"}
              render={<button type="button" aria-label={typeof it.label === "string" ? it.label : undefined} />} data-testid={it.testId} onSelect={() => { it.onSelect(); }}>
              {it.icon}<span>{it.label}</span>{it.shortcut && <kbd>{it.shortcut}</kbd>}
              </SdkMenuItem>
            </Fragment>
          ))}
        </MenuContent>
      </SdkMenu>
    </div>
  );
}
