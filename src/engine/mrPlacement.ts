import * as THREE from 'three';
import { classifyCharacterScale } from './sandboxFeatures';
import type { SupportKind } from './mrGrounding';

export type PlacementPose = 'sit' | 'lie' | 'stand';

export interface PlacementSurface {
  id: string;
  kind: SupportKind;
  x: number;
  y: number;
  z: number;
  halfU: number;
  halfV: number;
}

export interface PlacementSlot {
  id: string;
  surfaceId: string;
  ownerId: string | null;
  position: THREE.Vector3;
  yaw: number;
  halfW: number;
  halfL: number;
}

const BASE_FOOTPRINT: Record<PlacementPose, { w: number; l: number }> = {
  sit: { w: 0.5, l: 0.5 },
  lie: { w: 0.6, l: 1.8 },
  stand: { w: 0.5, l: 0.5 },
};

export function allowedSurfaceKinds(scale: number, pose: PlacementPose): SupportKind[] {
  const band = classifyCharacterScale(scale);
  if (pose === 'lie') {
    if (band === 'tiny') return ['bed', 'seat', 'table', 'floor'];
    if (band === 'giant') return ['floor', 'bed'];
    return ['bed', 'seat', 'floor'];
  }
  if (pose === 'sit') {
    if (band === 'tiny') return ['table', 'shelf', 'seat', 'bed', 'floor'];
    if (band === 'giant') return ['floor'];
    return ['seat', 'bed', 'floor'];
  }
  if (band === 'tiny') return ['table', 'shelf', 'seat', 'bed', 'floor'];
  if (band === 'giant') return ['floor'];
  return ['floor', 'seat'];
}

export interface CeilingFit {
  scale: number;
  suggestedPose: 'stand' | 'sit' | 'kneel';
}

export function fitScaleToCeiling(
  requested: number,
  baseHeightM: number,
  ceilingY: number | null
): CeilingFit {
  const scale = requested;
  if (ceilingY == null) return { scale, suggestedPose: 'stand' };
  const clearance = ceilingY - 0.1;
  const standing = baseHeightM * scale;
  if (standing <= clearance) return { scale, suggestedPose: 'stand' };
  if (standing * 0.75 <= clearance) return { scale, suggestedPose: 'sit' };
  if (standing * 0.6 <= clearance) return { scale, suggestedPose: 'kneel' };
  return {
    scale: Math.max(0.08, clearance / (baseHeightM * 0.6)),
    suggestedPose: 'kneel',
  };
}

export function placementPoseForMode(mode: string): PlacementPose {
  if (mode === 'sit' || mode === 'kneel') return 'sit';
  if (mode === 'lie_back' || mode === 'recline' || mode === 'sleep' || mode === 'awake') return 'lie';
  return 'stand';
}

export class PlacementPlanner {
  private slots: PlacementSlot[] = [];
  private counter = 0;

  public reserveSlot(
    ownerId: string,
    pose: PlacementPose,
    scale: number,
    userPos: THREE.Vector3,
    surfaces: PlacementSurface[]
  ): PlacementSlot | null {
    this.releaseOwner(ownerId);
    const kinds = allowedSurfaceKinds(scale, pose);
    const footprint = BASE_FOOTPRINT[pose];
    const halfW = footprint.w * scale * 0.5;
    const halfL = footprint.l * scale * 0.5;
    const tiny = scale < 0.45;
    const candidates = surfaces
      .filter((surface) => kinds.includes(surface.kind))
      .filter(
        (surface) =>
          Math.min(surface.halfU, surface.halfV) >= Math.min(halfW, halfL) &&
          Math.max(surface.halfU, surface.halfV) >= Math.max(halfW, halfL)
      )
      .sort((a, b) => {
        if (tiny) {
          const elevated = (kind: SupportKind) =>
            kind === 'table' || kind === 'shelf' || kind === 'seat' || kind === 'bed' ? 0 : 1;
          const rank = elevated(a.kind) - elevated(b.kind);
          if (rank !== 0) return rank;
        }
        const da = Math.hypot(a.x - userPos.x, a.z - userPos.z);
        const db = Math.hypot(b.x - userPos.x, b.z - userPos.z);
        return da - db;
      });

    for (const surface of candidates) {
      const slot = this.findFreeSpot(surface, pose, halfW, halfL, userPos);
      if (!slot) continue;
      slot.ownerId = ownerId;
      this.slots.push(slot);
      return slot;
    }
    return null;
  }

  public releaseOwner(ownerId: string): void {
    this.slots = this.slots.filter((slot) => slot.ownerId !== ownerId);
  }

  public occupiedCount(): number {
    return this.slots.length;
  }

  private findFreeSpot(
    surface: PlacementSurface,
    pose: PlacementPose,
    halfW: number,
    halfL: number,
    userPos: THREE.Vector3
  ): PlacementSlot | null {
    const steps = 5;
    let best: PlacementSlot | null = null;
    let bestScore = Infinity;
    const minU = -surface.halfU + halfW;
    const maxU = surface.halfU - halfW;
    const minV = -surface.halfV + halfL;
    const maxV = surface.halfV - halfL;
    if (minU > maxU || minV > maxV) return null;

    for (let iu = 0; iu < steps; iu++) {
      for (let iv = 0; iv < steps; iv++) {
        const u = THREE.MathUtils.lerp(minU, maxU, iu / (steps - 1));
        const v = THREE.MathUtils.lerp(minV, maxV, iv / (steps - 1));
        const position = new THREE.Vector3(surface.x + u, surface.y, surface.z + v);
        if (this.overlaps(surface.id, position, halfW, halfL)) continue;
        const score = position.distanceTo(userPos);
        if (score >= bestScore) continue;
        bestScore = score;
        const yaw =
          pose === 'lie'
            ? surface.halfU >= surface.halfV
              ? Math.PI / 2
              : 0
            : Math.atan2(userPos.x - position.x, userPos.z - position.z);
        best = {
          id: 'slot_' + ++this.counter,
          surfaceId: surface.id,
          ownerId: null,
          position,
          yaw,
          halfW,
          halfL,
        };
      }
    }
    return best;
  }

  private overlaps(surfaceId: string, position: THREE.Vector3, halfW: number, halfL: number): boolean {
    const radius = Math.hypot(halfW, halfL) * 0.8;
    return this.slots.some((slot) => {
      if (slot.surfaceId !== surfaceId) return false;
      const other = Math.hypot(slot.halfW, slot.halfL) * 0.8;
      return Math.hypot(slot.position.x - position.x, slot.position.z - position.z) < radius + other;
    });
  }
}

export async function promptRoomCaptureIfNeeded(
  session: XRSession,
  hasRoomScan: boolean
): Promise<boolean> {
  const captureSession = session as XRSession & { initiateRoomCapture?: () => Promise<void> };
  if (typeof captureSession.initiateRoomCapture !== 'function' || hasRoomScan) return false;
  try {
    await captureSession.initiateRoomCapture();
    return true;
  } catch {
    return false;
  }
}

export function sessionCanCaptureRoom(session: XRSession | null | undefined): boolean {
  return typeof (session as XRSession & { initiateRoomCapture?: unknown } | null)?.initiateRoomCapture ===
    'function';
}
