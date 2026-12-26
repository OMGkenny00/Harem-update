import * as THREE from 'three';
import { VRMUtils, type VRM } from '@pixiv/three-vrm';
import { logDiagnostic } from './diagnostics';
import { markSubsystemInitialized } from './buildIdentity';

type SavedBindState = {
  mesh: THREE.SkinnedMesh;
  bindMode: THREE.SkinnedMesh['bindMode'];
  bindMatrix: THREE.Matrix4;
  bindMatrixInverse: THREE.Matrix4;
};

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

function collectSkinnedMeshes(root: THREE.Object3D): THREE.SkinnedMesh[] {
  const meshes: THREE.SkinnedMesh[] = [];
  root.traverse((obj) => {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(obj as THREE.SkinnedMesh);
  });
  return meshes;
}

export function avatarHasPairedBodyMasks(root: THREE.Object3D): boolean {
  let found = false;
  root.traverse((obj) => {
    if (found) return;
    if (obj.userData?.__sanctuaryPairedBodyMask || obj.userData?.__sanctuaryPairedMaskRoot) {
      found = true;
    }
  });
  return found;
}

function captureBindState(root: THREE.Object3D): SavedBindState[] {
  return collectSkinnedMeshes(root).map((mesh) => ({
    mesh,
    bindMode: mesh.bindMode,
    bindMatrix: mesh.bindMatrix.clone(),
    bindMatrixInverse: mesh.bindMatrixInverse.clone(),
  }));
}

function restoreBindState(saved: SavedBindState[]): void {
  for (const entry of saved) {
    entry.mesh.bindMode = entry.bindMode;
    entry.mesh.bindMatrix.copy(entry.bindMatrix);
    entry.mesh.bindMatrixInverse.copy(entry.bindMatrixInverse);
  }
}

function disableSkinnedFrustumCulling(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.SkinnedMesh;
    if (mesh.isSkinnedMesh) mesh.frustumCulled = false;
  });
}

/**
 * Combine skeletons without letting three-vrm overwrite each mesh bind matrix
 * with identity. Identity rebinds explode VRM0 / centered / FBX avatars.
 */
export function combineSkeletonsPreservingBinds(root: THREE.Object3D): void {
  const saved = captureBindState(root);
  VRMUtils.combineSkeletons(root);
  restoreBindState(saved);
}

/**
 * Load-time optimization. Must run before paired body masks so later clothing
 * toggles can restore the complete vertex set and remapped skin indices.
 */
export function prepareAvatarRuntimeGeometry(root: THREE.Object3D): void {
  if (root.userData.__sanctuaryRuntimeGeometryPrepared) {
    disableSkinnedFrustumCulling(root);
    return;
  }
  if (avatarHasPairedBodyMasks(root)) {
    logDiagnostic('warning', 'model-fit', 'Skipped runtime geometry rewrite because paired body masks already exist', {
      root: root.name,
    });
    disableSkinnedFrustumCulling(root);
    return;
  }
  try {
    VRMUtils.removeUnnecessaryVertices(root);
    combineSkeletonsPreservingBinds(root);
    root.userData.__sanctuaryRuntimeGeometryPrepared = true;
    markSubsystemInitialized('paired-masks');
  } catch (error) {
    logDiagnostic('warning', 'model-fit', 'Runtime geometry optimization failed; leaving authored skinning intact', {
      root: root.name,
      error: String(error),
    });
  }
  disableSkinnedFrustumCulling(root);
}

export function optimizeVrmForMr(root: THREE.Object3D, vrm: VRM | null): void {
  void vrm;
  // Spawn must never rewrite geometry or skeletons. PR #60 ran
  // removeUnnecessaryVertices + combineSkeletons after paired masks, which
  // disposed masked buffers, dropped bones used only by hidden body triangles,
  // and rebound every SkinnedMesh with an identity bind matrix.
  if (avatarHasPairedBodyMasks(root) || root.userData.__sanctuaryRuntimeGeometryPrepared) {
    disableSkinnedFrustumCulling(root);
    return;
  }
  prepareAvatarRuntimeGeometry(root);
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
