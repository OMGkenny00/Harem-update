import assert from 'node:assert/strict';
import {
  getHumanoidBoneSide,
  normalizeHumanoidBoneLabel,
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
