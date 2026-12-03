import { activeZoneWindow } from './active-zone-window.ts';
import type { ZoneAddress } from './zone-projection.ts';

type Center = Readonly<{ x: number; z: number }>;
const key = (zone: Center): string => `${zone.x}:${zone.z}`;

/** Tracks reset evidence across candidate windows, not visibility or movement authorization. */
export class ActiveZoneRefresh {
  private readonly origin: Center;
  private readonly level: number;
  private center: Center;
  private expected: Set<string>;
  private readonly seen = new Set<string>();
  private dirty = true;
  private valid = true;

  /** Begins without trusting any earlier reset or boundary. */
  constructor(origin: Center, center: Center, level: number) {
    this.origin = { ...origin };
    this.level = level;
    this.center = { ...center };
    this.expected = this.window(center);
  }

  /** Carries only retained zone evidence; newly entered zones must reset again. */
  shift(center: Center): void {
    if (!this.valid) return;
    try {
      if (
        Math.abs(center.x - this.center.x) > 8 ||
        Math.abs(center.z - this.center.z) > 8 ||
        (center.x === this.center.x && center.z === this.center.z)
      )
        throw new Error('INVALID_ZONE_SHIFT');
      const next = this.window(center);
      for (const zone of this.seen) if (!next.has(zone)) this.seen.delete(zone);
      this.center = { ...center };
      this.expected = next;
      this.dirty = true;
    } catch {
      this.valid = false;
    }
  }

  /** Records a full reset only for a zone in the current expected window. */
  reset(zone: ZoneAddress): void {
    if (!this.valid) return;
    const id = key(zone);
    if (zone.level !== this.level || !this.expected.has(id)) {
      this.valid = false;
      return;
    }
    this.seen.add(id);
    this.dirty = true;
  }

  /** A location update must belong to a reset zone and requires a later boundary. */
  change(location: ZoneAddress): void {
    if (!this.valid) return;
    if (
      !Number.isSafeInteger(location.x) ||
      !Number.isSafeInteger(location.z) ||
      location.level !== this.level
    ) {
      this.valid = false;
      return;
    }
    const id = key({ x: Math.floor(location.x / 8) * 8, z: Math.floor(location.z / 8) * 8 });
    if (!this.expected.has(id) || !this.seen.has(id)) {
      this.valid = false;
      return;
    }
    this.dirty = true;
  }

  /** Records an ordered player-update boundary, not a guarantee against later changes. */
  boundary(): void {
    if (this.valid) this.dirty = false;
  }

  /** Returns whether every current zone reset and the latest change has a later boundary. */
  isFresh(candidateZones: number): boolean {
    return (
      this.valid &&
      !this.dirty &&
      candidateZones === this.expected.size &&
      this.seen.size === this.expected.size
    );
  }

  /** Builds the exact expected set for one center within this build area. */
  private window(center: Center): Set<string> {
    return new Set(activeZoneWindow(this.origin, center, this.level).map(key));
  }
}
