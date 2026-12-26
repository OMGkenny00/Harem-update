import * as THREE from 'three';
import { VRMUtils, type VRM } from '@pixiv/three-vrm';

export function clampPhysicsDelta(delta: number): number {
  return Math.min(Math.max(0, delta), 1 / 30);
}

export function springInterval(rank: number, distance: number, inView: boolean): number {
  if (!inView) return 6;
  if (rank === 0 || distance < 1.5) return 1;
  if (distance < 3.5) return 2;
  return 4;
}

export function shouldUpdateSecondaryMotion(
  frameIndex: number,
  rank: number,
  distance: number,
  inView: boolean
): boolean {
  const interval = springInterval(rank, distance, inView);
  return frameIndex % interval === rank % interval;
}

export function rankCharactersByDistance(
  positions: Array<{ id: string; x: number; z: number }>,
  userX: number,
  userZ: number
): Map<string, { rank: number; distance: number }> {
  const ranked = positions
    .map((entry) => ({
      id: entry.id,
      distance: Math.hypot(entry.x - userX, entry.z - userZ),
    }))
    .sort((a, b) => a.distance - b.distance);
  const result = new Map<string, { rank: number; distance: number }>();
  ranked.forEach((entry, rank) => {
    result.set(entry.id, { rank, distance: entry.distance });
  });
  return result;
}

export function optimizeVrmForMr(root: THREE.Object3D, vrm: VRM | null): void {
  try {
    VRMUtils.removeUnnecessaryVertices(root);
    VRMUtils.combineSkeletons(root);
  } catch {
    // Imported outfits can keep helper nodes that the optimizer cannot rewrite.
  }
  void vrm;
  root.traverse((obj) => {
    const mesh = obj as THREE.SkinnedMesh;
    if (mesh.isSkinnedMesh) mesh.frustumCulled = false;
  });
}

export class SecondaryMotionClock {
  private accum = new Map<string, number>();
  private frame = 0;

  public nextFrame(): number {
    this.frame += 1;
    return this.frame;
  }

  public consumeDelta(id: string, delta: number, updateNow: boolean): number | null {
    const next = (this.accum.get(id) ?? 0) + delta;
    if (!updateNow) {
      this.accum.set(id, next);
      return null;
    }
    this.accum.set(id, 0);
    return next;
  }

  public forget(id: string): void {
    this.accum.delete(id);
  }
}
