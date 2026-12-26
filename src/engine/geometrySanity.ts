import * as THREE from 'three';
import { logDiagnostic } from './diagnostics';

/** Refuse a paired-body mask that would hide more than this fraction of triangles. */
export const MAX_MASK_HIDE_RATIO = 0.95;

/** Refuse a ragdoll bone write whose local rotation jumps farther than this in one step. */
export const MAX_BONE_ANGLE_JUMP_RAD = THREE.MathUtils.degToRad(160);

/** Refuse a ragdoll bone write that teleports farther than this, scaled by character size. */
export const MAX_BONE_DISPLACEMENT_METERS = 1.35;

/** Skip a joint-limit impulse when the remaining error is anatomically implausible. */
export const MAX_JOINT_CORRECTION_RAD = THREE.MathUtils.degToRad(80);

const _prevWorldPos = new THREE.Vector3();
const _nextWorldPos = new THREE.Vector3();
const _deltaQuat = new THREE.Quaternion();

export function isFiniteQuaternion(q: THREE.Quaternion): boolean {
  return (
    Number.isFinite(q.x) &&
    Number.isFinite(q.y) &&
    Number.isFinite(q.z) &&
    Number.isFinite(q.w) &&
    q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w > 1e-10
  );
}

export function isFiniteVector3(v: THREE.Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

export function quaternionAngleRad(a: THREE.Quaternion, b: THREE.Quaternion): number {
  _deltaQuat.copy(a).invert().multiply(b);
  if (_deltaQuat.w < 0) {
    _deltaQuat.set(-_deltaQuat.x, -_deltaQuat.y, -_deltaQuat.z, -_deltaQuat.w);
  }
  return 2 * Math.acos(Math.min(1, Math.abs(_deltaQuat.w)));
}

export function maskHideRatio(hiddenTriangles: number, originalTriangles: number): number {
  if (originalTriangles <= 0) return 1;
  return hiddenTriangles / originalTriangles;
}

export function shouldRefuseBodyMask(
  hiddenTriangles: number,
  originalTriangles: number
): { refuse: boolean; reason: string | null } {
  if (originalTriangles <= 0) {
    return { refuse: true, reason: 'original body geometry has no triangles' };
  }
  if (hiddenTriangles >= originalTriangles) {
    return { refuse: true, reason: 'mask would hide every body triangle' };
  }
  const ratio = maskHideRatio(hiddenTriangles, originalTriangles);
  if (ratio > MAX_MASK_HIDE_RATIO) {
    return {
      refuse: true,
      reason: `mask would hide ${(ratio * 100).toFixed(1)}% of body triangles`,
    };
  }
  return { refuse: false, reason: null };
}

export function geometryIndicesAreSane(geometry: THREE.BufferGeometry): boolean {
  const position = geometry.getAttribute('position');
  if (!position || position.count <= 0) return false;
  const index = geometry.index;
  if (!index) return true;
  for (let i = 0; i < index.count; i++) {
    const value = index.getX(i);
    if (!Number.isInteger(value) || value < 0 || value >= position.count) return false;
  }
  return true;
}

export function shouldRefuseBoneDrive(
  bone: THREE.Object3D,
  nextLocalQuat: THREE.Quaternion,
  scale: number
): { refuse: boolean; reason: string | null; angleJumpRad: number; displacement: number } {
  if (!isFiniteQuaternion(nextLocalQuat)) {
    return { refuse: true, reason: 'non-finite bone quaternion', angleJumpRad: Infinity, displacement: Infinity };
  }
  const angleJumpRad = quaternionAngleRad(bone.quaternion, nextLocalQuat);
  bone.getWorldPosition(_prevWorldPos);
  const previousQuat = bone.quaternion.clone();
  bone.quaternion.copy(nextLocalQuat);
  bone.updateMatrixWorld(true);
  bone.getWorldPosition(_nextWorldPos);
  bone.quaternion.copy(previousQuat);
  bone.updateMatrixWorld(true);

  const displacement = _prevWorldPos.distanceTo(_nextWorldPos);
  const maxDisplacement = Math.max(0.18, MAX_BONE_DISPLACEMENT_METERS * Math.max(0.08, scale));
  if (!isFiniteVector3(_nextWorldPos)) {
    return { refuse: true, reason: 'non-finite bone world position', angleJumpRad, displacement };
  }
  if (angleJumpRad > MAX_BONE_ANGLE_JUMP_RAD) {
    return {
      refuse: true,
      reason: `bone angle jump ${THREE.MathUtils.radToDeg(angleJumpRad).toFixed(1)}deg`,
      angleJumpRad,
      displacement,
    };
  }
  if (displacement > maxDisplacement) {
    return {
      refuse: true,
      reason: `bone displacement ${displacement.toFixed(3)}m`,
      angleJumpRad,
      displacement,
    };
  }
  return { refuse: false, reason: null, angleJumpRad, displacement };
}

export function logSanityRefusal(
  category: string,
  message: string,
  data: Record<string, unknown>
): void {
  logDiagnostic('warning', category, message, data);
}

export function skeletonBonesAreFinite(skeleton: THREE.Skeleton): boolean {
  for (const bone of skeleton.bones) {
    if (!bone) return false;
    const e = bone.matrixWorld.elements;
    for (let i = 0; i < 16; i++) {
      if (!Number.isFinite(e[i])) return false;
    }
  }
  return true;
}
