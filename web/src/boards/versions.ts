/** Stream events may arrive before the response to our own write. Keep
 * them until that write is acknowledged, then compare exact versions.
 * An install adds one revision; a later read must not acknowledge somebody
 * else's intervening save as ours. */
export class BoardVersions {
  accepted: number;
  observed: number;
  pending = 0;
  constructor(version: number) { this.accepted = version; this.observed = version; }
  get conflict() { return this.pending === 0 && this.observed > this.accepted; }
  begin() { this.pending++; }
  observe(version: number) { this.observed = Math.max(this.observed, version); }
  accept(version: number) { this.accepted = Math.max(this.accepted, version); }
  finish(accepted?: number, observed?: number) {
    if (accepted !== undefined) this.accept(accepted);
    if (observed !== undefined) this.observe(observed);
    this.pending = Math.max(0, this.pending - 1);
    return this.conflict;
  }
}
