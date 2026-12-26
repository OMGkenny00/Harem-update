import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  MAX_SPAWNED_CHARACTERS,
  classifySurfaceNormal,
  pickSurfaceUnderPoint,
  spawnOffsetForIndex,
} from '../src/engine/sceneInteraction';

assert.equal(MAX_SPAWNED_CHARACTERS, 6);

const first = spawnOffsetForIndex(0);
const second = spawnOffsetForIndex(1);
assert.ok(first.distanceTo(second) > 0.2, 'spawn slots must not overlap');

assert.equal(classifySurfaceNormal(new THREE.Vector3(0, 1, 0)), 'furniture');
assert.equal(classifySurfaceNormal(new THREE.Vector3(1, 0, 0)), 'wall');

const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial());
floor.rotation.x = -Math.PI / 2;
floor.updateMatrixWorld(true);
const hit = pickSurfaceUnderPoint(new THREE.Vector3(0, 0.2, 0), [floor]);
assert.ok(hit, 'downward probe must find the floor');
assert.ok(Math.abs(hit!.point.y) < 0.05, 'floor hit should land near y=0');

const table = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, 0.7), new THREE.MeshBasicMaterial());
table.position.y = 0.73;
table.userData.__sanctuaryRaycastSource = 'global-mesh';
table.updateMatrixWorld(true);
const meshHit = pickSurfaceUnderPoint(new THREE.Vector3(0, 0.2, 0), [floor], 3.5, [table]);
assert.ok(meshHit, 'global mesh probe must find the table');
assert.ok(meshHit!.point.y > 0.7, 'mesh grounding must report furniture height');

console.log('sceneInteraction tests passed');
