import * as THREE from 'three';

export interface FbxMeshSkinningAudit {
  meshName: string;
  vertexCount: number;
  boneCount: number;
  invalidWeightCount: number;
  invalidBoneIndexCount: number;
  normalizedVertexCount: number;
  zeroWeightVertexCount: number;
  minValidWeightSumBeforeNormalization: number | null;
  maxValidWeightSumBeforeNormalization: number | null;
}

function readFour(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, index: number): [number, number, number, number] {
  return [attribute.getX(index), attribute.getY(index), attribute.getZ(index), attribute.getW(index)];
}

function writeFour(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, index: number, values: [number, number, number, number]): void {
  attribute.setXYZW(index, values[0], values[1], values[2], values[3]);
}

/**
 * Three.js FBXLoader reduces FBX vertices to their four strongest influences.
 * The retained values can still sum to less than one. Normalize those retained
 * influences and remove invalid bone references before the GPU skinning pass.
 * This deliberately does not invent replacement influences or alter bind poses.
 */
export function normalizeFbxSkinning(root: THREE.Object3D): FbxMeshSkinningAudit[] {
  const audits: FbxMeshSkinningAudit[] = [];

  root.traverse((object) => {
    if (!(object instanceof THREE.SkinnedMesh)) return;

    const geometry = object.geometry;
    const skinIndex = geometry.getAttribute('skinIndex');
    const skinWeight = geometry.getAttribute('skinWeight');
    const vertexCount = geometry.getAttribute('position')?.count ?? 0;
    const boneCount = object.skeleton?.bones.length ?? 0;

    const audit: FbxMeshSkinningAudit = {
      meshName: object.name || '(unnamed mesh)',
      vertexCount,
      boneCount,
      invalidWeightCount: 0,
      invalidBoneIndexCount: 0,
      normalizedVertexCount: 0,
      zeroWeightVertexCount: 0,
      minValidWeightSumBeforeNormalization: null,
      maxValidWeightSumBeforeNormalization: null,
    };

    if (!skinIndex || !skinWeight || skinIndex.itemSize < 4 || skinWeight.itemSize < 4 || boneCount === 0) {
      object.userData.__fbxSkinningAudit = audit;
      audits.push(audit);
      return;
    }

    for (let vertex = 0; vertex < vertexCount; vertex++) {
      const indices = readFour(skinIndex, vertex);
      const weights = readFour(skinWeight, vertex);
      let validSum = 0;

      for (let influence = 0; influence < 4; influence++) {
        const weight = weights[influence];
        const boneIndex = indices[influence];

        if (!Number.isFinite(weight) || weight < 0) {
          weights[influence] = 0;
          audit.invalidWeightCount++;
          continue;
        }

        if (weight > 0 && (!Number.isInteger(boneIndex) || boneIndex < 0 || boneIndex >= boneCount)) {
          weights[influence] = 0;
          indices[influence] = 0;
          audit.invalidBoneIndexCount++;
          continue;
        }

        validSum += weights[influence];
      }

      if (audit.minValidWeightSumBeforeNormalization === null || validSum < audit.minValidWeightSumBeforeNormalization) {
        audit.minValidWeightSumBeforeNormalization = validSum;
      }
      if (audit.maxValidWeightSumBeforeNormalization === null || validSum > audit.maxValidWeightSumBeforeNormalization) {
        audit.maxValidWeightSumBeforeNormalization = validSum;
      }

      if (validSum <= 1e-8) {
        audit.zeroWeightVertexCount++;
        writeFour(skinWeight, vertex, [0, 0, 0, 0]);
        writeFour(skinIndex, vertex, indices);
        continue;
      }

      if (Math.abs(validSum - 1) > 1e-4) {
        audit.normalizedVertexCount++;
        for (let influence = 0; influence < 4; influence++) {
          weights[influence] /= validSum;
        }
      }

      writeFour(skinWeight, vertex, weights);
      writeFour(skinIndex, vertex, indices);
    }

    skinWeight.needsUpdate = true;
    skinIndex.needsUpdate = true;
    object.userData.__fbxSkinningAudit = audit;
    audits.push(audit);
  });

  return audits;
}
