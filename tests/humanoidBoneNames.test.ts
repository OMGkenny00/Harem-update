import assert from 'node:assert/strict';
import {
  getHumanoidBoneSide,
  normalizeHumanoidBoneLabel,
  selectBestHumanoidBoneCandidate,
  selectBestHumanoidSkeletonCandidate,
} from '../src/engine/humanoidBoneNames';

const sideCases: Array<[string, 'left' | 'right' | null]> = [
  ['Right_shoulder', 'right'],
  ['Left_arm', 'left'],
  ['Left_elbow', 'left'],
  ['Right_wrist', 'right'],
  ['mixamorig:LeftArm', 'left'],
  ['J_Bip_L_UpperArm', 'left'],
  ['J_Bip_R_LowerArm', 'right'],
  ['upperarm.L', 'left'],
  ['forearm_R', 'right'],
  ['L_UpperArm', 'left'],
  ['Bip001 L ForeArm', 'left'],
  ['右腕', 'right'],
  ['左ひじ', 'left'],
  ['Hips', null],
  ['Spine', null],
  ['Shoulder_Helper', null],
];

for (const [name, expected] of sideCases) {
  assert.equal(getHumanoidBoneSide(name), expected, name);
}

const labelCases: Array<[string, string]> = [
  ['Right_shoulder', 'shoulder'],
  ['Left_arm', 'arm'],
  ['Left_elbow', 'elbow'],
  ['mixamorig:LeftArm', 'arm'],
  ['J_Bip_L_UpperArm', 'upperarm'],
  ['J_Bip_R_LowerArm', 'lowerarm'],
  ['upperarm.L', 'upperarm'],
  ['forearm_R', 'forearm'],
  ['Bip001 L ForeArm', 'forearm'],
];

for (const [name, expected] of labelCases) {
  assert.equal(normalizeHumanoidBoneLabel(name), expected, name);
}

console.log('Humanoid bone-name tests passed.');

const structuralA = { name: 'avatar-arm', children: 4 };
const structuralB = { name: 'accessory-arm', children: 0 };
assert.equal(
  selectBestHumanoidBoneCandidate([
    { value: structuralB, specificity: 8, descendantCount: 0 },
    { value: structuralA, specificity: 8, descendantCount: 4 },
  ]),
  structuralA,
  'prefer the candidate with the larger descendant chain'
);
assert.equal(
  selectBestHumanoidBoneCandidate([
    { value: structuralA, specificity: 8, descendantCount: 4 },
    { value: structuralB, specificity: 8, descendantCount: 4 },
  ]),
  null,
  'leave equally ranked duplicate bones unmapped instead of guessing'
);
assert.equal(
  selectBestHumanoidBoneCandidate([
    { value: structuralA, specificity: 4, descendantCount: 20 },
    { value: structuralB, specificity: 8, descendantCount: 0 },
  ]),
  structuralB,
  'prefer a semantically specific bone label before chain size'
);


const bodySkeleton = { name: 'body-skeleton' };
const clothingSkeleton = { name: 'clothing-skeleton' };
assert.equal(
  selectBestHumanoidSkeletonCandidate([
    { value: clothingSkeleton, mappedRoleCount: 16, isBodyMesh: false, vertexCount: 24000, boneCount: 220, stableKey: 'clothing' },
    { value: bodySkeleton, mappedRoleCount: 16, isBodyMesh: true, vertexCount: 18000, boneCount: 220, stableKey: 'body' },
  ]),
  bodySkeleton,
  'the body mesh wins when skeleton role coverage is equal'
);

const completeSkeleton = { name: 'complete-skeleton' };
assert.equal(
  selectBestHumanoidSkeletonCandidate([
    { value: bodySkeleton, mappedRoleCount: 8, isBodyMesh: true, vertexCount: 30000, boneCount: 220, stableKey: 'body' },
    { value: completeSkeleton, mappedRoleCount: 16, isBodyMesh: false, vertexCount: 12000, boneCount: 220, stableKey: 'complete' },
  ]),
  completeSkeleton,
  'complete humanoid role coverage beats a larger but incomplete mesh'
);

assert.equal(
  selectBestHumanoidSkeletonCandidate([
    { value: {}, mappedRoleCount: 12, isBodyMesh: false, vertexCount: 10000, boneCount: 200, stableKey: 'same' },
    { value: {}, mappedRoleCount: 12, isBodyMesh: false, vertexCount: 10000, boneCount: 200, stableKey: 'same' },
  ]),
  null,
  'identical skeleton candidates remain ambiguous'
);
