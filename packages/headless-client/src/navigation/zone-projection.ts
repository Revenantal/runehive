// Location layers and refresh behavior are informed by the pinned LostCity client and engine.
// Client: 7d6ca61abda277cfed87d542e9e4aa3fe383b38d; engine: 5522cd0cd82f0df07d99c142574d4706815f1c9c.
// See ../../LOSTCITY-LICENSE. This experimental projection is not a scene-safety certificate.

/** A client-visible static or dynamic location, addressed by its world anchor. */
export type SceneLocation = Readonly<{
  id: number;
  x: number;
  z: number;
  level: number;
  shape: number;
  rotation: number;
}>;
/** A whole 8-by-8 zone on one level. */
export type ZoneAddress = Readonly<{ x: number; z: number; level: number }>;
/** A location change as decoded from an ordinary zone update. */
export type LocationChange = Readonly<{
  x: number;
  z: number;
  level: number;
  shape: number;
  rotation: number;
  id: number | null;
}>;

/** Resolves the ordinary client's scene layer for a supported location shape. */
function layer(shape: number): number {
  if (!Number.isInteger(shape) || shape < 0 || shape > 22)
    throw new Error('UNSUPPORTED_LOCATION_SHAPE');
  if (shape < 4) return 0;
  if (shape < 9) return 1;
  if (shape < 22) return 2;
  return 3;
}

/** Validates a world anchor before it becomes a map key. */
function validAnchor(value: { x: number; z: number; level: number }): boolean {
  return (
    Number.isSafeInteger(value.x) &&
    value.x >= 0 &&
    value.x <= 16383 &&
    Number.isSafeInteger(value.z) &&
    value.z >= 0 &&
    value.z <= 16383 &&
    Number.isInteger(value.level) &&
    value.level >= 0 &&
    value.level <= 3
  );
}

/** Forms the exact scene identity used to replace one layer at one anchor. */
function locationKey(value: { x: number; z: number; level: number; shape: number }): string {
  return `${value.level}:${value.x}:${value.z}:${layer(value.shape)}`;
}

/** Forms a key for the zone containing a world anchor. */
function zoneKey(value: { x: number; z: number; level: number }): string {
  return `${value.level}:${Math.floor(value.x / 8) * 8}:${Math.floor(value.z / 8) * 8}`;
}

/**
 * Projects ordered updates over a caller-provided static baseline.
 * Tick boundaries and full coverage must be independently established by its caller.
 * Timed changes, missing packets, unknown assets and rebuilds require invalidation.
 */
export class ZoneProjection {
  private readonly baseline = new Map<string, SceneLocation>();
  private readonly current = new Map<string, SceneLocation>();
  private readonly required = new Set<string>();
  private readonly seen = new Set<string>();
  private invalid = false;
  private dirty = true;

  /** Validates the complete declared static baseline and required zone addresses. */
  constructor(locations: readonly SceneLocation[], zones: readonly ZoneAddress[]) {
    if (zones.length === 0) throw new Error('EMPTY_ZONE_COVERAGE');
    for (const zone of zones) {
      if (!validAnchor(zone) || zone.x % 8 !== 0 || zone.z % 8 !== 0)
        throw new Error('INVALID_ZONE');
      const key = zoneKey(zone);
      if (this.required.has(key)) throw new Error('DUPLICATE_ZONE');
      this.required.add(key);
    }
    for (const location of locations) {
      this.validateChange(location);
      if (!this.required.has(zoneKey(location))) throw new Error('LOCATION_OUTSIDE_COVERAGE');
      const key = locationKey(location);
      if (this.baseline.has(key)) throw new Error('AMBIGUOUS_LOCATION_LAYER');
      const copy = { ...location };
      this.baseline.set(key, copy);
      this.current.set(key, copy);
    }
  }

  /** Restores one explicitly refreshed zone to its static baseline before subsequent updates. */
  reset(zone: ZoneAddress): void {
    this.assertValid();
    if (!validAnchor(zone) || zone.x % 8 !== 0 || zone.z % 8 !== 0)
      return this.fail('INVALID_ZONE');
    const key = zoneKey(zone);
    if (!this.required.has(key)) return;
    for (const [id, location] of this.current)
      if (zoneKey(location) === key) this.current.delete(id);
    for (const [id, location] of this.baseline)
      if (zoneKey(location) === key) this.current.set(id, location);
    this.seen.add(key);
    this.dirty = true;
  }

  /** Applies one ordered add, replacement or deletion to its client scene layer. */
  apply(change: LocationChange): void {
    this.assertValid();
    try {
      this.validateChange(change);
    } catch {
      return this.fail('INVALID_LOCATION_CHANGE');
    }
    const zone = zoneKey(change);
    if (!this.required.has(zone)) return;
    if (!this.seen.has(zone)) return this.fail('ZONE_NOT_REFRESHED');
    const key = locationKey(change);
    if (change.id === null) this.current.delete(key);
    else this.current.set(key, { ...change, id: change.id });
    this.dirty = true;
  }

  /** Marks a proven end-of-update boundary; a timer or socket chunk is not such proof. */
  confirmBoundary(): void {
    this.assertValid();
    this.dirty = false;
  }

  /** Returns a defensive projection only after every required zone refreshed and a boundary was confirmed. */
  snapshot(): readonly SceneLocation[] | null {
    if (this.invalid || this.dirty || this.seen.size !== this.required.size) return null;
    return [...this.current.values()].map((location) => ({ ...location }));
  }

  /** Permanently invalidates this projection on unsupported updates, rebuild or lost continuity. */
  invalidate(): void {
    this.invalid = true;
  }

  /** Rejects attempts to reuse a projection after continuity is lost. */
  private assertValid(): void {
    if (this.invalid) throw new Error('PROJECTION_INVALID');
  }

  /** Discards projection confidence before reporting an invalid update. */
  private fail(code: string): never {
    this.invalidate();
    throw new Error(code);
  }

  /** Validates the identity and values of a location update. */
  private validateChange(value: LocationChange): void {
    if (
      !validAnchor(value) ||
      !Number.isInteger(value.rotation) ||
      value.rotation < 0 ||
      value.rotation > 3 ||
      (value.id !== null && (!Number.isSafeInteger(value.id) || value.id < 0 || value.id > 65535))
    )
      throw new Error('INVALID_LOCATION_CHANGE');
    layer(value.shape);
  }
}
