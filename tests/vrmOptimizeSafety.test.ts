import assert from 'node:assert/strict';
import * as THREE from 'three';
import { VRMUtils } from '@pixiv/three-vrm';
import {
  avatarHasPairedBodyMasks,
  combineSkeletonsPreservingBinds,
  optimizeVrmForMr,
  prepareAvatarRuntimeGeometry,
} from '../src/engine/mrRuntime';
import {
  applyPairedBodyMaskForRoot,
  buildPairedBodyMasks,
} from '../src/engine/pairedBodyMask';

function skinWorld(mesh: THREE.SkinnedMesh, vertexIndex: number): THREE.Vector3 {
  const v = new THREE.Vector3();
  mesh.getVertexPosition(vertexIndex, v);
  return v.applyMatrix4(mesh.matrixWorld);
}

function makeTwoBoneBody(root: THREE.Group): THREE.SkinnedMesh {
  const hips = new THREE.Bone();
  hips.name = 'Hips';
  const chest = new THREE.Bone();
  chest.name = 'Chest';
  chest.position.y = 0.4;
  hips.add(chest);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0, 0.1, 0, 0, 0, 0.2, 0,
    0, 0.4, 0, 0.1, 0.4, 0, 0, 0.6, 0,
  ], 3));
  geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([
    0, 0, 0, 0,
    0, 0, 0, 0,
    0, 0, 0, 0,
    1, 0, 0, 0,
    1, 0, 0, 0,
    1, 0, 0, 0,
  ], 4));
  geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute([
    1, 0, 0, 0,
    1, 0, 0, 0,
    1, 0, 0, 0,
    1, 0, 0, 0,
    1, 0, 0, 0,
    1, 0, 0, 0,
  ], 4));
  geom.setIndex([0, 1, 2, 3, 4, 5]);
  geom.computeVertexNormals();

  const mesh = new THREE.SkinnedMesh(geom, new THREE.MeshBasicMaterial({ name: 'N00_000_00_Body_00_SKIN' }));
  mesh.name = 'Body_(merged)';
  mesh.bindMode = THREE.AttachedBindMode;
  root.add(hips, mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([hips, chest]));
  return mesh;
}

{
  const root = new THREE.Group();
  root.rotation.y = Math.PI;
  root.position.set(0.12, 0.03, -0.4);
  const mesh = makeTwoBoneBody(root);
  const beforeBind = mesh.bindMatrix.clone();
  const beforeWorld = skinWorld(mesh, 5);

  VRMUtils.combineSkeletons(root);
  assert.equal(mesh.bindMatrix.equals(new THREE.Matrix4()), true, 'stock combineSkeletons rebinds with identity');

  mesh.bindMatrix.copy(beforeBind);
  mesh.bindMatrixInverse.copy(beforeBind).invert();
  root.updateMatrixWorld(true);
  mesh.skeleton.update();

  combineSkeletonsPreservingBinds(root);
  root.updateMatrixWorld(true);
  mesh.skeleton.update();
  const afterWorld = skinWorld(mesh, 5);
  assert.ok(beforeBind.equals(mesh.bindMatrix), 'safe combine must restore the authored bind matrix');
  assert.ok(beforeWorld.distanceTo(afterWorld) < 1e-5, 'safe combine must keep skinned vertices in place');
}

{
  const root = new THREE.Group();
  root.rotation.y = Math.PI;
  root.position.set(0.12, 0.03, -0.4);
  const body = makeTwoBoneBody(root);

  const precut = body.clone();
  precut.userData.__sanctuaryPairedCutBody = true;
  precut.visible = false;
  precut.geometry = body.geometry.clone();
  precut.geometry.setIndex([0, 1, 2]);
  root.add(precut);

  const garment = new THREE.SkinnedMesh(
    body.geometry.clone(),
    new THREE.MeshBasicMaterial({ name: 'CLOTH_Top' })
  );
  garment.name = 'Top';
  garment.userData.__sanctuaryClothingAttachment = true;
  garment.bind(body.skeleton);
  root.add(garment);

  prepareAvatarRuntimeGeometry(root);
  buildPairedBodyMasks(root);
  applyPairedBodyMaskForRoot(root);
  assert.equal(avatarHasPairedBodyMasks(root), true);

  const state = body.userData.__sanctuaryPairedBodyMask as {
    originalGeometry: THREE.BufferGeometry;
  };
  const originalVerts = state.originalGeometry.getAttribute('position').count;
  const bonesBeforeSpawn = body.skeleton.bones.map((bone) => bone.name);
  const bindBeforeSpawn = body.bindMatrix.clone();
  const chestBefore = skinWorld(body, 5);

  optimizeVrmForMr(root, null);
  root.updateMatrixWorld(true);
  body.skeleton.update();

  assert.equal(
    state.originalGeometry.getAttribute('position').count,
    originalVerts,
    'spawn must not delete masked body vertices from the restore geometry'
  );
  assert.deepEqual(
    body.skeleton.bones.map((bone) => bone.name),
    bonesBeforeSpawn,
    'spawn must not drop bones that hidden body triangles still use'
  );
  assert.ok(bindBeforeSpawn.equals(body.bindMatrix), 'spawn must keep the preserved bind matrix');
  const chestAfter = skinWorld(body, 5);
  assert.ok(Number.isFinite(chestAfter.x + chestAfter.y + chestAfter.z));
  assert.ok(chestBefore.distanceTo(chestAfter) < 1e-4, 'spawn optimize must not explode restored skinning');

  garment.visible = false;
  applyPairedBodyMaskForRoot(root);
  root.updateMatrixWorld(true);
  body.skeleton.update();
  const restoredChest = skinWorld(body, 5);
  assert.equal(body.geometry.getAttribute('position').count, originalVerts);
  assert.ok(Number.isFinite(restoredChest.x + restoredChest.y + restoredChest.z));
}

console.log('vrmOptimizeSafety tests passed');
