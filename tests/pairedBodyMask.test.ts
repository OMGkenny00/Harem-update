import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildPairedBodyMasks,
  applyPairedBodyMaskForRoot,
} from '../src/engine/modelStorage';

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
  const bodyPos = [0,0,0, 1,0,0, 1,1,0, 0,1,0, 0,1,0, 1,1,0, 1,2,0, 0,2,0];
  const body = makeSkinned('Body_(merged)', bodyPos, [0,1,2, 0,2,3, 4,5,6, 4,6,7], 'N00_000_00_Body_00_SKIN');
  const precut = makeSkinned('Body_(merged)', bodyPos, [0,1,2, 4,6,7], 'N00_000_00_Body_00_SKIN');
  precut.userData.__sanctuaryPairedCutBody = true;
  precut.visible = false;

  const top = makeSkinned('Top', [0,1.2,0.01, 1,1.2,0.01, 1,1.8,0.01, 0,1.8,0.01], [0,1,2, 0,2,3], 'CLOTH_Top');
  top.userData.__sanctuaryClothingAttachment = true;
  const bottoms = makeSkinned('Bottoms', [0,0.2,0.01, 1,0.2,0.01, 1,0.8,0.01, 0,0.8,0.01], [0,1,2, 0,2,3], 'CLOTH_Bottoms');
  bottoms.userData.__sanctuaryClothingAttachment = true;
  const shoes = makeSkinned('Shoes', [0,0,0.01, 0.5,0,0.01, 0.5,0.4,0.01, 0,0.4,0.01], [0,1,2, 0,2,3], 'CLOTH_Shoes');
  shoes.userData.__sanctuaryClothingAttachment = true;

  root.add(body, precut, top, bottoms, shoes);
  return { root, body, top, bottoms, shoes };
}

// Build + repeated toggle + full restoration
{
  const { root, body, top, bottoms, shoes } = setup();
  const before = triangleCount(body);
  buildPairedBodyMasks(root);
  const afterBuild = triangleCount(body);
  assert.ok(afterBuild <= before, 'build must not increase triangle count');

  // The test must prove that the real VRoid body renderer was discovered and
  // that the surface sampler produced garment masks. Never inject fake masks:
  // doing so would let a broken body-discovery path pass.
  const state = body.userData.__sanctuaryPairedBodyMask as
    { masksByGarment: Map<THREE.Object3D, Set<number>> } | undefined;
  assert.ok(state, 'Body_(merged) must be discovered and receive paired mask state');
  assert.ok(state.masksByGarment.size > 0, 'surface sampling must produce at least one garment mask');
  assert.ok(state.masksByGarment.has(top), 'top garment must receive its own mask');
  assert.ok(state.masksByGarment.has(bottoms), 'bottoms garment must receive its own mask');

  const counts = new Set<number>();
  for (let i = 0; i < 20; i++) {
    top.visible = i % 2 === 0;
    bottoms.visible = i % 3 !== 0;
    shoes.visible = i % 4 !== 0;
    applyPairedBodyMaskForRoot(root);
    const c = triangleCount(body);
    assert.ok(c >= 1 && c <= before, `toggle ${i} produced invalid triangle count ${c}`);
    counts.add(c);
  }

  // Full off must restore
  top.visible = false;
  bottoms.visible = false;
  shoes.visible = false;
  applyPairedBodyMaskForRoot(root);
  const restored = triangleCount(body);
  assert.equal(restored, before, 'all clothing disabled must restore original triangle count');

  // Re-apply same state is stable
  applyPairedBodyMaskForRoot(root);
  assert.equal(triangleCount(body), restored, 're-applying disabled state is stable');
}

console.log('pairedBodyMask tests passed');
