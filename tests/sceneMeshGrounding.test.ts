import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  choosePreferredSurface,
  createRaycastMesh,
  isGlobalSceneMeshLabel,
  isRoomShellMeshLabel,
  raycastSupportSurface,
  resolveGroundingHit,
  scoreSurfaceForScale,
} from '../src/engine/sceneMeshGrounding';
import { pickSurfaceUnderPoint } from '../src/engine/sceneInteraction';

assert.equal(isGlobalSceneMeshLabel('global mesh'), true);
assert.equal(isGlobalSceneMeshLabel('global_mesh'), true);
assert.equal(isRoomShellMeshLabel('wall'), true);
assert.equal(isRoomShellMeshLabel('couch'), false);

const identityPose = {
  transform: {
    position: { x: 0, y: 0, z: 0 },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
  },
};

function boxMesh(width: number, height: number, depth: number, y: number): THREE.Mesh {
  const geom = new THREE.BoxGeometry(width, height, depth);
  geom.translate(0, y, 0);
  const pos = geom.getAttribute('position');
  const vertices = new Float32Array(pos.array as ArrayLike<number>);
  const index = geom.getIndex();
  const indices = index ? new Uint32Array(index.array as ArrayLike<number>) : new Uint32Array();
  geom.dispose();
  return createRaycastMesh(vertices, indices, identityPose, 'global-mesh');
}

const table = boxMesh(0.8, 0.08, 0.8, 0.72);
table.userData.__sanctuaryRaycastSource = 'global-mesh';
const tableHit = raycastSupportSurface([table], 0, 0, 1.8);
assert.ok(tableHit, 'global mesh raycast must hit the tabletop');
assert.ok(Math.abs(tableHit!.point.y - 0.76) < 0.05, `table height should be near 0.76, got ${tableHit!.point.y}`);
assert.equal(tableHit!.kind, 'furniture');
assert.equal(tableHit!.source, 'global-mesh');

const miss = resolveGroundingHit({
  x: 4,
  z: 4,
  fromY: 1.8,
  meshes: [table],
});
assert.equal(miss.source, 'floor');
assert.equal(miss.point.y, 0);

const plane = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial());
plane.rotation.x = -Math.PI / 2;
plane.position.y = 0.42;
plane.updateMatrixWorld(true);
const planeHit = pickSurfaceUnderPoint(new THREE.Vector3(0, 0.2, 0), [plane], 3.5, [table]);
assert.ok(planeHit);
assert.ok(planeHit!.point.y > 0.7, 'scene mesh must win over a lower plane');

const planeOnly = pickSurfaceUnderPoint(new THREE.Vector3(0, 0.2, 0), [plane]);
assert.ok(planeOnly);
assert.ok(Math.abs(planeOnly!.point.y - 0.42) < 0.03, 'planes remain the fallback when no mesh is present');

const tinyFloor = { x: 0, y: 0, z: 0, kind: 'floor' as const, footprint: 2.4, source: 'floor' as const };
const tinyTable = { x: 0.4, y: 0.74, z: 0, kind: 'furniture' as const, footprint: 0.8, source: 'global-mesh' as const };
assert.ok(scoreSurfaceForScale(0.18, tinyTable) > scoreSurfaceForScale(0.18, tinyFloor));
assert.equal(choosePreferredSurface(0.18, tinyFloor, [tinyTable]).kind, 'furniture');

const giantTable = { x: 0, y: 0.74, z: 0, kind: 'furniture' as const, footprint: 0.7, source: 'plane' as const };
const giantFloor = { x: 0.3, y: 0, z: 0, kind: 'floor' as const, footprint: 2.4, source: 'floor' as const };
assert.ok(scoreSurfaceForScale(2.2, giantFloor) > scoreSurfaceForScale(2.2, giantTable));
assert.equal(choosePreferredSurface(2.2, giantTable, [giantFloor]).kind, 'floor');

assert.equal(choosePreferredSurface(1.0, tinyFloor, [tinyTable]).kind, 'floor', 'normal scale keeps the current surface');

table.geometry.dispose();
(table.material as THREE.Material).dispose();
console.log('sceneMeshGrounding tests passed');
