import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  applyPairedBodyMaskForRoot,
  buildPairedBodyMasks,
} from '../src/engine/modelStorage';
import { isHairOrAccessoryMesh, isPairedClothingMesh } from '../src/engine/pairedBodyMask';
import { sanitizeAvatarMaterials } from '../src/engine/avatarMaterials';
import {
  clampCharacterScale,
  clampChestScale,
  isWaistOnlyGrabMode,
  shouldLookAtPlayerByDefault,
  usesDynamicRagdoll,
} from '../src/engine/sandboxFeatures';

function makeSkinned(name: string, positions: number[], indices: number[], materialName = name): THREE.SkinnedMesh {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const vertCount = positions.length / 3;
  const skinIndex = new Float32Array(vertCount * 4);
  const skinWeight = new Float32Array(vertCount * 4);
  for (let i = 0; i < vertCount; i++) {
    skinIndex[i * 4] = 0;
    skinWeight[i * 4] = 1;
  }
  geom.setAttribute('skinIndex', new THREE.Float32BufferAttribute(skinIndex, 4));
  geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  const bone = new THREE.Bone();
  const skeleton = new THREE.Skeleton([bone]);
  const mesh = new THREE.SkinnedMesh(geom, new THREE.MeshBasicMaterial({ name: materialName }));
  mesh.name = name;
  mesh.add(bone);
  mesh.bind(skeleton);
  return mesh;
}

function triangleCount(mesh: THREE.SkinnedMesh): number {
  const idx = mesh.geometry.index;
  return idx ? Math.floor(idx.count / 3) : 0;
}

function setup() {
  const root = new THREE.Group();
  // Complete body: feet (y=0..0.28), legs, torso, chest.
  const bodyPos = [
    0, 0, 0, 1, 0, 0, 1, 0.28, 0, 0, 0.28, 0,
    0, 0.28, 0, 1, 0.28, 0, 1, 1.0, 0, 0, 1.0, 0,
    0, 1.0, 0, 1, 1.0, 0, 1, 2.0, 0, 0, 2.0, 0,
  ];
  const body = makeSkinned(
    'Body_(merged)',
    bodyPos,
    [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11],
    'N00_000_00_Body_00_SKIN'
  );
  // Creator-cut reference keeps only the exposed lower-leg and upper-chest faces.
  const precut = makeSkinned(
    'Body_(merged)',
    bodyPos,
    [4, 5, 6, 8, 10, 11],
    'N00_000_00_Body_00_SKIN'
  );
  precut.userData.__sanctuaryPairedCutBody = true;
  precut.visible = false;

  const top = makeSkinned('Top', [0, 1.15, 0.01, 1, 1.15, 0.01, 1, 1.85, 0.01, 0, 1.85, 0.01], [0, 1, 2, 0, 2, 3], 'CLOTH_Top');
  top.userData.__sanctuaryClothingAttachment = true;
  const bottoms = makeSkinned('Bottoms', [0, 0.32, 0.01, 1, 0.32, 0.01, 1, 0.95, 0.01, 0, 0.95, 0.01], [0, 1, 2, 0, 2, 3], 'CLOTH_Bottoms');
  bottoms.userData.__sanctuaryClothingAttachment = true;
  const shoes = makeSkinned('Shoes', [0, 0, 0.01, 1, 0, 0.01, 1, 0.26, 0.01, 0, 0.26, 0.01], [0, 1, 2, 0, 2, 3], 'CLOTH_Shoes');
  shoes.userData.__sanctuaryClothingAttachment = true;
  const hair = makeSkinned('Hair', [0, 1.9, 0.01, 1, 1.9, 0.01, 1, 2.1, 0.01, 0, 2.1, 0.01], [0, 1, 2, 0, 2, 3], 'HAIR');
  hair.userData.__sanctuaryClothingAttachment = true;

  root.add(body, precut, top, bottoms, shoes, hair);
  return { root, body, top, bottoms, shoes, hair };
}

{
  const { root, body, top, bottoms, shoes, hair } = setup();
  const before = triangleCount(body);
  const originalIndex = Array.from(body.geometry.index!.array);
  buildPairedBodyMasks(root);
  const afterBuild = triangleCount(body);
  assert.ok(afterBuild <= before, 'build must not increase triangle count');

  const state = body.userData.__sanctuaryPairedBodyMask as
    { masksByGarment: Map<THREE.Object3D, Set<number>>; originalGeometry: THREE.BufferGeometry } | undefined;
  assert.ok(state, 'Body_(merged) must be discovered and receive paired mask state');
  assert.ok(state.masksByGarment.size > 0, 'surface sampling must produce at least one garment mask');
  assert.ok(state.masksByGarment.has(top), 'top garment must receive its own mask');
  assert.ok(state.masksByGarment.has(bottoms), 'bottoms garment must receive its own mask');
  assert.ok(state.masksByGarment.has(shoes), 'shoes must receive a feet mask');
  assert.equal(state.masksByGarment.has(hair), false, 'hair must not own body cut masks');
  assert.equal(isHairOrAccessoryMesh(hair), true);
  assert.equal(isPairedClothingMesh(hair), false);

  const topOnly = triangleCount(body);
  top.visible = true;
  bottoms.visible = false;
  shoes.visible = false;
  applyPairedBodyMaskForRoot(root);
  const afterTop = triangleCount(body);
  assert.ok(afterTop < before, 'enabling only the top must hide the matching body region');

  bottoms.visible = true;
  applyPairedBodyMaskForRoot(root);
  const afterTopAndBottoms = triangleCount(body);
  assert.ok(afterTopAndBottoms <= afterTop, 'enabling bottoms must not restore top cuts');

  top.visible = false;
  applyPairedBodyMaskForRoot(root);
  const afterBottomsOnly = triangleCount(body);
  assert.ok(afterBottomsOnly > afterTopAndBottoms, 'disabling the top must restore its body region');
  assert.ok(afterBottomsOnly < before, 'bottoms cuts must remain while bottoms stay enabled');

  shoes.visible = true;
  top.visible = false;
  bottoms.visible = false;
  applyPairedBodyMaskForRoot(root);
  const shoesOnly = triangleCount(body);
  assert.ok(shoesOnly < before, 'shoes must hide the original feet');
  shoes.visible = false;
  applyPairedBodyMaskForRoot(root);
  assert.equal(triangleCount(body), before, 'disabling shoes must restore the feet');

  for (let i = 0; i < 24; i++) {
    top.visible = i % 2 === 0;
    bottoms.visible = i % 3 !== 0;
    shoes.visible = i % 4 !== 0;
    applyPairedBodyMaskForRoot(root);
    const c = triangleCount(body);
    assert.ok(c >= 1 && c <= before, `toggle ${i} produced invalid triangle count ${c}`);
  }

  top.visible = false;
  bottoms.visible = false;
  shoes.visible = false;
  applyPairedBodyMaskForRoot(root);
  assert.equal(triangleCount(body), before, 'all clothing disabled must restore original triangle count');
  applyPairedBodyMaskForRoot(root);
  assert.equal(triangleCount(body), before, 're-applying disabled state is stable');

  const restoredIndex = Array.from(state.originalGeometry.index!.array);
  assert.deepEqual(restoredIndex, originalIndex, 'original body index must stay intact after repeated toggles');
  assert.ok(topOnly >= 1);
}

{
  const root = new THREE.Group();
  const mesh = makeSkinned('Shoes', [0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 2], 'CLOTH_Shoes');
  mesh.userData.__sanctuaryClothingAttachment = true;
  const mat = mesh.material as THREE.MeshBasicMaterial;
  mat.color.setRGB(0.02, 0.02, 0.02);
  mat.map = new THREE.Texture();
  mat.transparent = true;
  mat.opacity = 0.45;
  (mat as THREE.MeshBasicMaterial & { vertexColors: boolean }).vertexColors = true;
  root.add(mesh);
  sanitizeAvatarMaterials(root);
  assert.equal(mat.vertexColors, false, 'invalid vertex-colour mode must be disabled when no colour attribute exists');
  assert.equal(mat.color.r, 0.02, 'authored material tint must be preserved');
  assert.equal(mat.transparent, true, 'intentional material transparency must be preserved');
  assert.equal(mat.opacity, 0.45, 'authored material opacity must be preserved');
  assert.equal(mat.map.colorSpace, THREE.SRGBColorSpace, 'base-colour texture must use sRGB');
}

{
  assert.equal(clampCharacterScale(0.1), 0.1);
  assert.equal(clampCharacterScale(0.01), 0.08);
  assert.equal(clampCharacterScale(2), 2);
  assert.equal(clampCharacterScale(4), 2.8);
  assert.equal(clampChestScale(0.2), 0.7);
  assert.equal(usesDynamicRagdoll('sleep'), true);
  assert.equal(usesDynamicRagdoll('awake'), true);
  assert.equal(usesDynamicRagdoll('motion_gravity'), false);
  assert.equal(usesDynamicRagdoll('motion_float'), false);
  assert.equal(isWaistOnlyGrabMode('motion_float'), true);
  assert.equal(shouldLookAtPlayerByDefault('awake'), true);
  assert.equal(shouldLookAtPlayerByDefault('sleep'), false);
}

console.log('pairedBodyMask tests passed');
