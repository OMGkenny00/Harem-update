import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  MAX_JOINT_CORRECTION_RAD,
  MAX_MASK_HIDE_RATIO,
  geometryIndicesAreSane,
  shouldRefuseBodyMask,
  shouldRefuseBoneDrive,
} from '../src/engine/geometrySanity';
import { applyPairedBodyMaskForRoot } from '../src/engine/pairedBodyMask';

assert.equal(shouldRefuseBodyMask(0, 10).refuse, false);
assert.equal(shouldRefuseBodyMask(9, 10).refuse, false);
assert.equal(shouldRefuseBodyMask(10, 10).refuse, true);
assert.equal(shouldRefuseBodyMask(Math.ceil(10 * MAX_MASK_HIDE_RATIO) + 1, 10).refuse, true);

const geom = new THREE.BufferGeometry();
geom.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
geom.setIndex([0, 1, 2]);
assert.equal(geometryIndicesAreSane(geom), true);
geom.setIndex([0, 1, 9]);
assert.equal(geometryIndicesAreSane(geom), false);

const bone = new THREE.Bone();
bone.quaternion.identity();
bone.updateMatrixWorld(true);
const sane = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.2);
assert.equal(shouldRefuseBoneDrive(bone, sane, 1).refuse, false);

const exploded = new THREE.Quaternion(Number.NaN, 0, 0, 1);
assert.equal(shouldRefuseBoneDrive(bone, exploded, 1).refuse, true);

const flipped = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
assert.equal(shouldRefuseBoneDrive(bone, flipped, 1).refuse, true);

assert.ok(MAX_JOINT_CORRECTION_RAD > THREE.MathUtils.degToRad(28));
assert.ok(MAX_JOINT_CORRECTION_RAD < THREE.MathUtils.degToRad(90));

{
  const root = new THREE.Group();
  const bodyGeom = new THREE.BufferGeometry();
  bodyGeom.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0,
  ], 3));
  bodyGeom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  ], 4));
  bodyGeom.setAttribute('skinWeight', new THREE.Float32BufferAttribute([
    1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0,
  ], 4));
  bodyGeom.setIndex([0, 1, 2, 1, 3, 2]);
  const boneHips = new THREE.Bone();
  const mesh = new THREE.SkinnedMesh(bodyGeom, new THREE.MeshBasicMaterial({ name: 'N00_Body_SKIN' }));
  mesh.name = 'Body_(merged)';
  mesh.bind(new THREE.Skeleton([boneHips]));
  root.add(boneHips, mesh);

  const original = mesh.geometry.clone();
  mesh.userData.__sanctuaryPairedBodyMask = {
    originalGeometry: original,
    originalIndexCount: 6,
    masksByGarment: new Map(),
    lastHiddenCount: 0,
  };
  mesh.userData.__sanctuaryPairedMaskRoot = root;

  const garment = new THREE.SkinnedMesh(bodyGeom.clone(), new THREE.MeshBasicMaterial({ name: 'CLOTH' }));
  garment.userData.__sanctuaryClothingAttachment = true;
  garment.bind(mesh.skeleton);
  root.add(garment);
  mesh.userData.__sanctuaryPairedBodyMask.masksByGarment.set(garment, new Set([0, 1]));

  applyPairedBodyMaskForRoot(root);
  assert.equal(
    mesh.geometry,
    original,
    'a mask that would hide every body triangle must restore original geometry'
  );
}

console.log('geometrySanityGuards tests passed');
