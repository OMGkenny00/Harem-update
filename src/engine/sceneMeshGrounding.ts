import * as THREE from 'three';
import { classifyCharacterScale } from './sandboxFeatures';

export type GroundingSurfaceKind = 'floor' | 'furniture' | 'wall';

export type GroundingHit = {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  kind: GroundingSurfaceKind;
  source: 'global-mesh' | 'furniture-mesh' | 'plane' | 'floor';
};

export type SupportCandidate = {
  x: number;
  y: number;
  z: number;
  kind: GroundingSurfaceKind;
  footprint: number;
  source: GroundingHit['source'];
};

const _raycaster = new THREE.Raycaster();
const _origin = new THREE.Vector3();
const _down = new THREE.Vector3(0, -1, 0);
const _normal = new THREE.Vector3();

export function isGlobalSceneMeshLabel(label: string | undefined | null): boolean {
  return /global[\s_-]?mesh/.test((label ?? '').toLowerCase().trim());
}

export function isRoomShellMeshLabel(label: string | undefined | null): boolean {
  const normalized = (label ?? '').toLowerCase().trim();
  if (!normalized) return false;
  if (isGlobalSceneMeshLabel(normalized)) return true;
  return /^(room|wall|floor|ceiling|door|window|other)$/.test(normalized) ||
    /wall|floor|ceiling|door|window/.test(normalized);
}

export function classifyGroundingNormal(normal: THREE.Vector3): GroundingSurfaceKind {
  if (normal.y > 0.65) return normal.y > 0.92 ? 'floor' : 'furniture';
  if (Math.abs(normal.y) < 0.35) return 'wall';
  return 'floor';
}

export function buildXrMeshGeometry(
  vertices: Float32Array,
  indices: Uint32Array
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(vertices.slice(), 3));
  geometry.setIndex(new THREE.BufferAttribute(indices.slice(), 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function applyXrSpacePose(
  object: THREE.Object3D,
  pose: {
    transform: {
      position: { x: number; y: number; z: number };
      orientation: { x: number; y: number; z: number; w: number };
    };
  }
): void {
  object.position.set(
    pose.transform.position.x,
    pose.transform.position.y,
    pose.transform.position.z
  );
  object.quaternion.set(
    pose.transform.orientation.x,
    pose.transform.orientation.y,
    pose.transform.orientation.z,
    pose.transform.orientation.w
  );
  object.updateMatrixWorld(true);
}

export function createRaycastMesh(
  vertices: Float32Array,
  indices: Uint32Array,
  pose: {
    transform: {
      position: { x: number; y: number; z: number };
      orientation: { x: number; y: number; z: number; w: number };
    };
  },
  source: 'global-mesh' | 'furniture-mesh'
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    buildXrMeshGeometry(vertices, indices),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  mesh.visible = false;
  mesh.userData.__sanctuaryRaycastSource = source;
  applyXrSpacePose(mesh, pose);
  return mesh;
}

export function disposeRaycastMesh(mesh: THREE.Mesh | null | undefined): void {
  if (!mesh) return;
  mesh.geometry.dispose();
  const material = mesh.material;
  if (Array.isArray(material)) material.forEach((entry) => entry.dispose());
  else material.dispose();
}

export function raycastSupportSurface(
  meshes: THREE.Object3D[],
  x: number,
  z: number,
  fromY: number,
  maxDistance = 4.5
): GroundingHit | null {
  if (meshes.length === 0) return null;
  _origin.set(x, fromY, z);
  _raycaster.set(_origin, _down);
  _raycaster.near = 0;
  _raycaster.far = maxDistance;
  const hits = _raycaster.intersectObjects(meshes, true);
  for (const hit of hits) {
    if (!hit.face) continue;
    _normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).normalize();
    if (_normal.y < 0.42) continue;
    const source =
      (hit.object.userData.__sanctuaryRaycastSource as GroundingHit['source'] | undefined) ??
      'furniture-mesh';
    const kind = hit.point.y <= 0.08 && _normal.y > 0.86 ? 'floor' : classifyGroundingNormal(_normal);
    if (kind === 'wall') continue;
    return {
      point: hit.point.clone(),
      normal: _normal.clone(),
      kind: kind === 'floor' && hit.point.y > 0.1 ? 'furniture' : kind,
      source: source === 'global-mesh' || source === 'furniture-mesh' ? source : 'furniture-mesh',
    };
  }
  return null;
}

export function floorFallbackHit(x: number, z: number): GroundingHit {
  return {
    point: new THREE.Vector3(x, 0, z),
    normal: new THREE.Vector3(0, 1, 0),
    kind: 'floor',
    source: 'floor',
  };
}

export function resolveGroundingHit(options: {
  x: number;
  z: number;
  fromY: number;
  meshes?: THREE.Object3D[];
  planeHit?: GroundingHit | null;
}): GroundingHit {
  const meshHit = options.meshes?.length
    ? raycastSupportSurface(options.meshes, options.x, options.z, options.fromY)
    : null;
  if (meshHit) return meshHit;
  if (options.planeHit && options.planeHit.kind !== 'wall') return options.planeHit;
  return floorFallbackHit(options.x, options.z);
}

export function scoreSurfaceForScale(scale: number, candidate: SupportCandidate): number {
  const band = classifyCharacterScale(scale);
  if (candidate.kind === 'wall') return -100;
  if (band === 'tiny') {
    if (candidate.kind === 'furniture' && candidate.y >= 0.28 && candidate.y <= 1.2) {
      return 8 + Math.min(1.2, candidate.y) - Math.abs(candidate.footprint - 0.45) * 0.15;
    }
    if (candidate.kind === 'floor' || candidate.y < 0.12) return 1.2;
    return 2;
  }
  if (band === 'giant') {
    if (candidate.kind === 'floor' || candidate.y < 0.12) return 8 + Math.min(2.4, candidate.footprint);
    if (candidate.footprint >= 1.15 && candidate.y <= 0.55) return 4.5;
    return 0.4;
  }
  if (candidate.kind === 'furniture') return 4 + Math.min(0.8, candidate.y);
  return 3.2;
}

export function choosePreferredSurface(
  scale: number,
  current: SupportCandidate,
  nearby: SupportCandidate[],
  maxTravel = 1.45
): SupportCandidate {
  const band = classifyCharacterScale(scale);
  if (band === 'normal') return current;

  let best = current;
  let bestScore = scoreSurfaceForScale(scale, current);
  for (const candidate of nearby) {
    const dx = candidate.x - current.x;
    const dz = candidate.z - current.z;
    if (Math.hypot(dx, dz) > maxTravel) continue;
    const score = scoreSurfaceForScale(scale, candidate);
    if (score > bestScore + 0.05) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}
