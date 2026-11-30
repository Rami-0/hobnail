import { useState, type CSSProperties } from "react";
import { mediaSrc, useFeedAccent } from "./accent.ts";

/** A feed's own icon (through the media proxy), or its name's first letter
 * on its accent when it has none or the icon fails. Replaces the provider's
 * generic badge wherever a feed is named. */
export function FeedAvatar({ icon, name, className = "service-icon" }: { icon?: string | null; name: string; className?: string }) {
  const accent = useFeedAccent(icon, name);
  const [failed, setFailed] = useState<string | null>(null);
  const style = { "--fa": accent } as CSSProperties;
  if (icon && failed !== icon) {
    return <img className={`${className} feed-avatar`} style={style} src={mediaSrc(icon)} alt="" onError={() => setFailed(icon)} />;
  }
  return <span className={`${className} feed-avatar feed-letter`} style={style} aria-hidden="true">{Array.from(name.trim())[0]?.toUpperCase() ?? "?"}</span>;
}
