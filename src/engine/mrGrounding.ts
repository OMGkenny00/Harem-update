import * as THREE from 'three';
import {
  raycastSupportSurface,
  type GroundingHit,
  type GroundingSurfaceKind,
} from './sceneMeshGrounding';

export type SupportKind = 'floor' | 'seat' | 'bed' | 'table' | 'shelf' | 'other';

const _up = new THREE.Vector3(0, 1, 0);
const _planeFacing = new THREE.Vector3(0, 0, 1);
const _shadowNormal = new THREE.Vector3();

export function normalizeSemanticLabel(label: string | undefined | null): string {
  return (label ?? '').toLowerCase().trim().replace(/[\s-]+/g, '_');
}

export function classifySemanticSupport(
  label: string | undefined | null,
  topY: number,
  kind: GroundingSurfaceKind
): SupportKind {
  const normalized = normalizeSemanticLabel(label);
  if (normalized === 'floor' || kind === 'floor' || topY < 0.08) return 'floor';
  if (normalized === 'couch' || normalized === 'sofa' || normalized === 'chair') return 'seat';
  if (normalized === 'bed') return 'bed';
  if (normalized === 'table' || normalized === 'desk') return 'table';
  if (normalized === 'shelf') return 'shelf';
  if (kind === 'wall') return 'other';
  if (topY >= 0.28 && topY <= 0.58) return 'seat';
  if (topY > 0.58 && topY <= 1.2) return 'table';
  return 'other';
}

/**
 * Soft seats and beds compress under a character. Returns a downward offset
 * in metres, scaled by character scale and reduced when lying down.
 */
export function cushionSinkMeters(kind: SupportKind, scale: number, lying: boolean): number {
  const base = kind === 'bed' ? 0.035 : kind === 'seat' ? 0.025 : 0;
  if (base === 0) return 0;
  const posture = lying ? 0.7 : 1;
  const safeScale = Math.max(0.08, scale);
  return THREE.MathUtils.clamp(base * Math.pow(safeScale, 1.5) * posture, 0, 0.06);
}

/** Small downward bias so feet visually touch coarse scanned surfaces. */
export function footContactBiasMeters(scale: number): number {
  return -0.004 * Math.max(0.08, scale);
}

export function groundedSupportHeight(
  surfaceY: number,
  kind: SupportKind,
  scale: number,
  lying: boolean
): number {
  return surfaceY - cushionSinkMeters(kind, scale, lying) + footContactBiasMeters(scale);
}

export function clampSurfaceNormal(normal: THREE.Vector3, maxTiltRad = 0.18): THREE.Vector3 {
  _shadowNormal.copy(normal);
  if (_shadowNormal.y < 0.5) {
    return _shadowNormal.set(0, 1, 0);
  }
  _shadowNormal.normalize();
  const tilt = Math.acos(THREE.MathUtils.clamp(_shadowNormal.y, -1, 1));
  if (tilt <= maxTiltRad) return _shadowNormal.clone();
  const limited = new THREE.Vector3().copy(_up).lerp(_shadowNormal, maxTiltRad / Math.max(tilt, 1e-5));
  return limited.normalize();
}

export function contactShadowLiftMeters(depthSensingActive: boolean): number {
  return depthSensingActive ? 0.008 : 0.005;
}

export function stabilizeGroundDecal(mat: THREE.Material, depthSensingActive: boolean): void {
  mat.depthTest = true;
  mat.depthWrite = false;
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = depthSensingActive ? -2 : -1;
  mat.polygonOffsetUnits = depthSensingActive ? -2 : -1;
}

export function classifyOcclusionMaterials(root: THREE.Object3D): {
  cutout: THREE.Material[];
  blended: THREE.Material[];
} {
  const cutout: THREE.Material[] = [];
  const blended: THREE.Material[] = [];
  const seen = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!(mesh instanceof THREE.Mesh)) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of mats) {
      if (!material || seen.has(material)) continue;
      seen.add(material);
      material.depthTest = true;
      if (material.transparent && material.alphaTest === 0) blended.push(material);
      else cutout.push(material);
    }
  });
  return { cutout, blended };
}

export function placeContactShadowOnSurface(
  mesh: THREE.Mesh,
  material: THREE.MeshBasicMaterial,
  x: number,
  z: number,
  hit: GroundingHit | null,
  fallbackY: number,
  liftHeight: number,
  scale: number,
  depthSensingActive: boolean
): void {
  const y = hit ? hit.point.y : fallbackY;
  const normal = hit ? clampSurfaceNormal(hit.normal) : _up;
  // PlaneGeometry faces +Z, so align that axis with the sampled surface normal.
  mesh.quaternion.setFromUnitVectors(_planeFacing, normal);
  mesh.position.set(x, y, z).addScaledVector(normal, contactShadowLiftMeters(depthSensingActive));
  const fade = THREE.MathUtils.clamp(1 - (liftHeight - 0.15) * 0.45, 0, 1);
  mesh.scale.setScalar((0.92 + (1 - fade) * 0.4) * scale);
  material.opacity = 0.08 + fade * 0.46;
  mesh.visible = fade > 0.02;
  stabilizeGroundDecal(material, depthSensingActive);
}

interface CachedHit {
  hit: GroundingHit | null;
  stamp: number;
}

/** Reuses downward scene-mesh queries while the sample point stays inside a small cell. */
export class CachedSurfaceQuery {
  private readonly cache = new Map<string, CachedHit>();

  constructor(
    public cellSize = 0.03,
    public maxAgeMs = 500
  ) {}

  public invalidate(): void {
    this.cache.clear();
  }

  public sampleDown(
    meshes: THREE.Object3D[],
    x: number,
    z: number,
    fromY: number,
    nowMs: number,
    maxDistance = 4.5
  ): GroundingHit | null {
    if (meshes.length === 0) return null;
    const key =
      Math.round(x / this.cellSize) +
      ':' +
      Math.round(z / this.cellSize) +
      ':' +
      Math.round(fromY * 10);
    const cached = this.cache.get(key);
    if (cached && nowMs - cached.stamp < this.maxAgeMs) return cached.hit;
    const hit = raycastSupportSurface(meshes, x, z, fromY, maxDistance);
    this.cache.set(key, { hit, stamp: nowMs });
    return hit;
  }
}
