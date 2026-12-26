import * as THREE from 'three';
import {
  floorFallbackHit,
  raycastSupportSurface,
  resolveGroundingHit,
  type GroundingHit,
} from './sceneMeshGrounding';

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

function toSceneHit(hit: GroundingHit): SceneSurfaceHit {
  return {
    point: hit.point,
    normal: hit.normal,
    kind: hit.kind === 'floor' && hit.point.y > 0.1 ? 'furniture' : hit.kind,
  };
}

export function pickSurfaceUnderPoint(
  origin: THREE.Vector3,
  colliders: THREE.Object3D[],
  maxDistance = 3.5,
  sceneMeshes: THREE.Object3D[] = []
): SceneSurfaceHit | null {
  const fromY = origin.y + 1.4;
  const meshHit = raycastSupportSurface(sceneMeshes, origin.x, origin.z, fromY, maxDistance);
  if (meshHit) return toSceneHit(meshHit);

  if (colliders.length === 0) {
    return toSceneHit(floorFallbackHit(origin.x, origin.z));
  }
  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(origin.x, fromY, origin.z),
    new THREE.Vector3(0, -1, 0),
    0,
    maxDistance
  );
  const hits = raycaster.intersectObjects(colliders, true);
  const hit = hits.find((entry) => entry.face);
  if (!hit || !hit.face) {
    return toSceneHit(
      resolveGroundingHit({
        x: origin.x,
        z: origin.z,
        fromY,
        meshes: sceneMeshes,
      })
    );
  }
  const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
  return {
    point: hit.point.clone(),
    normal,
    kind: classifySurfaceNormal(normal),
  };
}
