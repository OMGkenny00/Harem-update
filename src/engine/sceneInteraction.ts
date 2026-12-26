import * as THREE from 'three';

export const MAX_SPAWNED_CHARACTERS = 6;

export type SceneSurfaceHit = {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  kind: 'floor' | 'furniture' | 'wall';
};

export function spawnOffsetForIndex(index: number): THREE.Vector3 {
  const slot = index % 6;
  const ring = Math.floor(index / 6);
  const angle = (slot / 6) * Math.PI * 2;
  const radius = 0.55 + ring * 0.45;
  return new THREE.Vector3(Math.sin(angle) * radius, 0.25, 0.45 + Math.cos(angle) * radius * 0.35);
}

export function classifySurfaceNormal(normal: THREE.Vector3): SceneSurfaceHit['kind'] {
  if (normal.y > 0.65) return 'furniture';
  if (Math.abs(normal.y) < 0.35) return 'wall';
  return 'floor';
}

export function pickSurfaceUnderPoint(
  origin: THREE.Vector3,
  colliders: THREE.Object3D[],
  maxDistance = 3.5
): SceneSurfaceHit | null {
  if (colliders.length === 0) {
    return {
      point: new THREE.Vector3(origin.x, 0, origin.z),
      normal: new THREE.Vector3(0, 1, 0),
      kind: 'floor',
    };
  }
  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(origin.x, origin.y + 1.4, origin.z),
    new THREE.Vector3(0, -1, 0),
    0,
    maxDistance
  );
  const hits = raycaster.intersectObjects(colliders, true);
  const hit = hits.find((entry) => entry.face);
  if (!hit || !hit.face) {
    return {
      point: new THREE.Vector3(origin.x, 0, origin.z),
      normal: new THREE.Vector3(0, 1, 0),
      kind: 'floor',
    };
  }
  const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
  return {
    point: hit.point.clone(),
    normal,
    kind: classifySurfaceNormal(normal),
  };
}
