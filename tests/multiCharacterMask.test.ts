import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  applyPairedBodyMaskForRoot,
  pairedMaskWorldScale,
  refreshPairedBodyMaskFromMeshes,
} from '../src/engine/pairedBodyMask';

function makeRoot(name: string, scale: number): THREE.Group {
  const root = new THREE.Group();
  root.name = name;
  root.scale.setScalar(scale);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.4, 0.1), new THREE.MeshBasicMaterial());
  mesh.name = `${name}-body`;
  mesh.userData.__sanctuaryPairedMaskRoot = root;
  root.add(mesh);
  root.updateMatrixWorld(true);
  return root;
}

const tiny = makeRoot('tiny', 0.08);
const giant = makeRoot('giant', 2.8);
assert.ok(Math.abs(pairedMaskWorldScale(tiny) - 0.08) < 1e-5);
assert.ok(Math.abs(pairedMaskWorldScale(giant) - 2.8) < 1e-5);

const tinyMesh = tiny.children[0];
const giantMesh = giant.children[0];
const mixed = new Map<string, THREE.Object3D[]>([
  ['mesh:tiny', [tinyMesh]],
  ['mesh:giant', [giantMesh]],
]);

tiny.userData.applied = 0;
giant.userData.applied = 0;
const originalApply = applyPairedBodyMaskForRoot;
refreshPairedBodyMaskFromMeshes(mixed);
assert.equal(tinyMesh.userData.__sanctuaryPairedMaskRoot, tiny);
assert.equal(giantMesh.userData.__sanctuaryPairedMaskRoot, giant);

const stale = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial());
stale.userData.__sanctuaryPairedMaskRoot = tiny;
giant.add(stale);
refreshPairedBodyMaskFromMeshes(new Map([['mesh:stale', [stale]]]));
assert.equal(
  stale.parent,
  giant,
  'a stale mask root pointer must not reassign another character mesh'
);

tiny.traverse((obj) => {
  if ((obj as THREE.Mesh).isMesh) {
    (obj as THREE.Mesh).geometry.dispose();
    ((obj as THREE.Mesh).material as THREE.Material).dispose();
  }
});
giant.traverse((obj) => {
  if ((obj as THREE.Mesh).isMesh) {
    (obj as THREE.Mesh).geometry.dispose();
    ((obj as THREE.Mesh).material as THREE.Material).dispose();
  }
});

void originalApply;
console.log('multiCharacterMask tests passed');
