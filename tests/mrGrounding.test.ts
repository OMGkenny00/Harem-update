import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  CachedSurfaceQuery,
  classifyOcclusionMaterials,
  classifySemanticSupport,
  clampSurfaceNormal,
  contactShadowLiftMeters,
  cushionSinkMeters,
  footContactBiasMeters,
  groundedSupportHeight,
  placeContactShadowOnSurface,
  stabilizeGroundDecal,
} from '../src/engine/mrGrounding';
import { createRaycastMesh } from '../src/engine/sceneMeshGrounding';

assert.equal(classifySemanticSupport('couch', 0.42, 'furniture'), 'seat');
assert.equal(classifySemanticSupport('bed', 0.38, 'furniture'), 'bed');
assert.equal(classifySemanticSupport('table', 0.74, 'furniture'), 'table');
assert.equal(classifySemanticSupport('floor', 0.01, 'floor'), 'floor');
assert.equal(classifySemanticSupport('', 0.44, 'furniture'), 'seat');

assert.equal(cushionSinkMeters('floor', 1, false), 0);
assert.ok(cushionSinkMeters('seat', 1, false) > cushionSinkMeters('seat', 1, true));
assert.ok(cushionSinkMeters('bed', 2.4, false) <= 0.06);
assert.ok(footContactBiasMeters(1) < 0);
assert.ok(groundedSupportHeight(0.42, 'seat', 1, false) < 0.42);

const tilted = clampSurfaceNormal(new THREE.Vector3(0.4, 0.7, 0.2));
assert.ok(tilted.y > 0.9, 'large furniture tilt must be limited');
assert.equal(contactShadowLiftMeters(true), 0.008);
assert.equal(contactShadowLiftMeters(false), 0.005);

const shadowMat = new THREE.MeshBasicMaterial({ depthWrite: true });
stabilizeGroundDecal(shadowMat, true);
assert.equal(shadowMat.depthTest, true);
assert.equal(shadowMat.depthWrite, false);
assert.equal(shadowMat.polygonOffsetFactor, -2);

const shadow = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.76), new THREE.MeshBasicMaterial());
placeContactShadowOnSurface(
  shadow,
  shadow.material as THREE.MeshBasicMaterial,
  0.2,
  -0.1,
  {
    point: new THREE.Vector3(0.2, 0.44, -0.1),
    normal: new THREE.Vector3(0, 1, 0),
    kind: 'furniture',
    source: 'global-mesh',
  },
  0,
  0.2,
  1,
  true
);
assert.ok(Math.abs(shadow.position.y - 0.448) < 0.002, 'contact shadow must sit just above the sampled surface');
const shadowFacing = new THREE.Vector3(0, 0, 1).applyQuaternion(shadow.quaternion);
assert.ok(shadowFacing.y > 0.98, 'contact shadow must lie on the supporting surface');

const identityPose = {
  transform: {
    position: { x: 0, y: 0, z: 0 },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
  },
};
const geom = new THREE.BoxGeometry(0.8, 0.08, 0.8);
geom.translate(0, 0.72, 0);
const pos = geom.getAttribute('position');
const vertices = new Float32Array(pos.array as ArrayLike<number>);
const index = geom.getIndex();
const indices = index ? new Uint32Array(index.array as ArrayLike<number>) : new Uint32Array();
geom.dispose();
const table = createRaycastMesh(vertices, indices, identityPose, 'global-mesh');
const cache = new CachedSurfaceQuery(0.03, 500);
const first = cache.sampleDown([table], 0, 0, 1.8, 1000);
const second = cache.sampleDown([table], 0.005, 0.004, 1.8, 1100);
assert.ok(first && second);
assert.equal(first, second, 'nearby queries inside the cache window must reuse the same hit');
cache.invalidate();
const third = cache.sampleDown([table], 0, 0, 1.8, 1200);
assert.ok(third);
assert.notEqual(third, first, 'invalidate must force a fresh raycast');

const root = new THREE.Group();
const cutout = new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.4, depthTest: false });
const blended = new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0, depthTest: false });
root.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), cutout));
root.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), blended));
const classified = classifyOcclusionMaterials(root);
assert.equal(cutout.depthTest, true);
assert.equal(blended.depthTest, true);
assert.equal(classified.cutout.includes(cutout), true);
assert.equal(classified.blended.includes(blended), true);

table.geometry.dispose();
(table.material as THREE.Material).dispose();
console.log('mrGrounding tests passed');
