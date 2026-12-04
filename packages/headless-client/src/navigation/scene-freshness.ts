// A partial zone update is only a header for later operations, or a bundle of them; the
// collision-relevant operations are detected by the journal, not by the header's name.
const invalidatingPackets = new Set([
  'REBUILD_NORMAL',
  'UPDATE_ZONE_FULL_FOLLOWS',
  'LOC_ADD_CHANGE',
  'LOC_DEL',
  'P_LOCMERGE',
  'LOC_ANIM',
]);

/** Opaque capture token scoped to one freshness tracker. */
export type CaptureToken = object;
/** A ticket that is valid only while the observed scene remains unchanged. */
export type SceneTicket = Readonly<{ isCurrent(): boolean }>;

/** Tracks invalidations; it does not reconstruct or attest to a dynamic scene. */
export class SceneFreshness {
  private generation = 0;
  private connected = true;
  private incompleteInput = false;
  private readonly captures = new WeakMap<CaptureToken, number>();

  /** Invalidates captured scenes when a relevant ordered packet arrives. */
  onPacket(name: string): void {
    if (invalidatingPackets.has(name)) this.generation++;
  }

  /** Invalidates prior captures and blocks new tickets while a frame is incomplete. */
  setInputIncomplete(incomplete: boolean): void {
    if (incomplete && !this.incompleteInput) this.generation++;
    this.incompleteInput = incomplete;
  }

  /** Invalidates prior captures while keeping the session connected. */
  invalidate(): void {
    this.generation++;
  }

  /** Invalidates the scene permanently when the source session ends. */
  disconnect(): void {
    this.connected = false;
    this.generation++;
  }

  /** Starts a capture before reading its scene inputs. */
  beginCapture(): CaptureToken {
    const token = {};
    this.captures.set(token, this.generation);
    return token;
  }

  /** Commits only after the caller has independently established dynamic-scene reconciliation. */
  commitCapture(token: CaptureToken, dynamicSceneReconciled: boolean): SceneTicket | null {
    const captured = this.captures.get(token);
    this.captures.delete(token);
    if (
      !this.connected ||
      this.incompleteInput ||
      captured === undefined ||
      captured !== this.generation ||
      !dynamicSceneReconciled
    )
      return null;
    const generation = this.generation;
    return {
      isCurrent: () => this.connected && !this.incompleteInput && this.generation === generation,
    };
  }
}
