import { Component, Suspense, type ReactNode } from "react";
import { onReconnect } from "../live/runtime.ts";
import { Button } from "./Button.tsx";
import { isChunkError, reloadOnce } from "./chunk.ts";
import { Banner } from "./Note.tsx";

/** The error banner: Retry when the part can be drawn again, else Reload. */
export function LoadError({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return <Banner kind="bad" action={<Button size="sm" onClick={onRetry ?? (() => location.reload())}>{onRetry ? "Retry" : "Reload"}</Button>}>{children}</Banner>;
}

function tabStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const reloadForChunk = () => reloadOnce(tabStore(), Date.now(), () => location.reload());

/** Reload for a missing chunk once the server answers (it may be restarting). */
async function reloadWhenUp(): Promise<boolean> {
  try {
    const r = await fetch("/healthz", { cache: "no-store" });
    return r.ok && reloadForChunk();
  } catch {
    return false;
  }
}

interface Props {
  children: ReactNode;
  fallback: ReactNode;
  /** Replaces the error banner (null for parts that may vanish). */
  failed?: ReactNode;
  /** Lets the owner reset the state that mounted the part. */
  onError?: () => void;
  /** A new value draws a failed part again (the data it drew changed). */
  resetKey?: unknown;
}

// A failed part is drawn again when the live stream comes back (it may
// have failed while the server was down) and from the banner's Retry. A
// chunk that did not load cannot be imported again by this document: with
// the error banner, the page reloads once the server answers (ui/chunk.ts);
// parts with their own `failed` keep it.
export class LoadBoundary extends Component<Props> {
  override state = { failed: false, chunk: false };
  private off: (() => void) | null = null;

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, chunk: isChunkError(error) };
  }

  override componentDidCatch(error: unknown) {
    this.props.onError?.();
    if (this.props.failed === undefined && isChunkError(error)) void reloadWhenUp();
  }

  override componentDidMount() {
    this.watch();
  }

  override componentDidUpdate(prev: Props) {
    this.watch();
    if (this.state.failed && !this.state.chunk && !Object.is(prev.resetKey, this.props.resetKey)) this.retry();
  }

  override componentWillUnmount() {
    this.stopWatching();
  }

  /** Listen for the stream's return only while failed. */
  private watch() {
    if (this.state.failed && !this.off) this.off = onReconnect(this.again);
    else if (!this.state.failed) this.stopWatching();
  }

  private stopWatching() {
    this.off?.();
    this.off = null;
  }

  /** The server answers again: draw it again, or reload for a missing chunk. */
  private again = () => {
    if (!this.state.chunk) this.retry();
    else if (this.props.failed === undefined) reloadForChunk();
  };

  private retry = () => {
    this.setState({ failed: false, chunk: false });
  };

  override render() {
    const { children, fallback, failed } = this.props;
    if (!this.state.failed) return <Suspense fallback={fallback}>{children}</Suspense>;
    if (failed !== undefined) return failed;
    return <LoadError onRetry={this.state.chunk ? undefined : this.retry}>Could not load this content.</LoadError>;
  }
}
