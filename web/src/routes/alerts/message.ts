/** Older servers append the restart count even when the state includes it. */
export function alertMessage(message: string): string {
  return message.replace(/(restarting \((\d+) restarts in [^()]+\)) \(\2\)$/, "$1");
}
