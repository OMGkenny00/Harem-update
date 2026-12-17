import assert from 'node:assert/strict';
import * as THREE from 'three';
import { normalizeFbxSkinning } from '../src/engine/fbxSkinning';

const root = new THREE.Group();
const boneA = new THREE.Bone();
const boneB = new THREE.Bone();
root.add(boneA, boneB);

const geometry = new THREE.BufferGeometry();
geometry.setAttribute('position', new THREE.Float32BufferAttribute([
  0, 0, 0,
  1, 0, 0,
], 3));
geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([
  0, 1, 0, 1,
  9, 1, 0, 0,
], 4));
geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute([
  0.4, 0.3, 0.2, 0.1,
  0.5, 0.5, -0.1, 0,
], 4));

const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
mesh.bind(new THREE.Skeleton([boneA, boneB]));
root.add(mesh);

const audits = normalizeFbxSkinning(root);
assert.equal(audits.length, 1);
assert.equal(audits[0].invalidBoneIndexCount, 1);
assert.equal(audits[0].invalidWeightCount, 1);
assert.equal(audits[0].normalizedVertexCount, 1);
assert.equal(audits[0].zeroWeightVertexCount, 0);

const weights = geometry.getAttribute('skinWeight');
const firstSum = weights.getX(0) + weights.getY(0) + weights.getZ(0) + weights.getW(0);
const secondSum = weights.getX(1) + weights.getY(1) + weights.getZ(1) + weights.getW(1);
assert.ok(Math.abs(firstSum - 1) < 1e-5);
assert.ok(Math.abs(secondSum - 1) < 1e-5);
assert.equal(weights.getX(1), 0);
assert.equal(weights.getY(1), 1);
assert.equal(mesh.userData.__fbxSkinningAudit, audits[0]);

console.log('FBX skinning normalization tests passed.');
