import assert from 'node:assert/strict';
import {
  CHARACTER_SCALE_MAX,
  CHARACTER_SCALE_MIN,
  CHEST_SCALE_MAX,
  CHEST_SCALE_MIN,
} from '../src/engine/sandboxFeatures';
import {
  canSpawnAnotherCharacter,
  characterScaleFromSlider,
  chestScaleFromSlider,
  cycleSelectedInstanceId,
  depthOcclusionToggleLabel,
  depthOcclusionToggleVisible,
  listVrSandboxControlIds,
  roomScanButtonVisible,
  roomScanStatusLabel,
  sandboxMotionModeIds,
  selectedCharacterScaleIndependent,
  sliderFromCharacterScale,
  sliderFromChestScale,
  spawnCapacityLabel,
} from '../src/engine/vrPanelState';
import type { SpawnedCharacterInfo } from '../src/types/sanctuary';

assert.equal(canSpawnAnotherCharacter(0), true);
assert.equal(canSpawnAnotherCharacter(5), true);
assert.equal(canSpawnAnotherCharacter(6), false);
assert.equal(spawnCapacityLabel(2), 'Characters 2/6');

assert.equal(characterScaleFromSlider(0), CHARACTER_SCALE_MIN);
assert.equal(characterScaleFromSlider(1), CHARACTER_SCALE_MAX);
assert.ok(Math.abs(sliderFromCharacterScale(1) - (1 - CHARACTER_SCALE_MIN) / (CHARACTER_SCALE_MAX - CHARACTER_SCALE_MIN)) < 1e-6);
assert.equal(chestScaleFromSlider(0), CHEST_SCALE_MIN);
assert.equal(chestScaleFromSlider(1), CHEST_SCALE_MAX);
assert.ok(sliderFromChestScale(1) > 0 && sliderFromChestScale(1) < 1);

const spawned = [
  { instanceId: 'a' },
  { instanceId: 'b' },
  { instanceId: 'c' },
];
assert.equal(cycleSelectedInstanceId(spawned, 'a', 1), 'b');
assert.equal(cycleSelectedInstanceId(spawned, 'a', -1), 'c');
assert.equal(cycleSelectedInstanceId([], 'a', 1), null);

assert.deepEqual(sandboxMotionModeIds(), ['sleep', 'awake', 'motion_gravity', 'motion_float']);

const runtimeOff = {
  spawnedCount: 1,
  maxSpawned: 6,
  depthSensingSupported: false,
  depthOcclusionEnabled: false,
  roomScanAvailable: false,
  roomCaptureAvailable: false,
  anchorsSupported: false,
};
const runtimeOn = {
  ...runtimeOff,
  depthSensingSupported: true,
  depthOcclusionEnabled: true,
};
assert.equal(depthOcclusionToggleVisible(runtimeOff), false);
assert.equal(depthOcclusionToggleVisible(runtimeOn), true);
assert.equal(depthOcclusionToggleLabel(runtimeOn), 'Depth Occlusion: ON');

const selected = {
  instanceId: 'a',
  modelId: 'model',
  name: 'Avatar',
  mode: 'awake',
  scale: 1,
  chestScale: 1,
  pinnedCount: 0,
  lookAtPlayer: true,
  thrustEnabled: false,
  thrustSpeed: 1,
  toggles: [],
} as SpawnedCharacterInfo;

const controls = listVrSandboxControlIds(selected, runtimeOn);
for (const id of [
  'character-scale-slider',
  'chest-scale-slider',
  'mode-sleep',
  'mode-awake',
  'mode-motion_gravity',
  'mode-motion_float',
  'place-surface-btn',
  'remove-selected-character',
  'cycle-next-character',
  'depth-occlusion-toggle',
]) {
  assert.ok(controls.includes(id), `VR panel must expose ${id}`);
}
assert.equal(listVrSandboxControlIds(selected, runtimeOff).includes('depth-occlusion-toggle'), false);
assert.equal(roomScanButtonVisible(runtimeOff), false);
assert.equal(
  roomScanButtonVisible({ ...runtimeOff, roomCaptureAvailable: true, roomScanAvailable: false }),
  true
);
assert.ok(roomScanStatusLabel({ ...runtimeOn, roomScanAvailable: true, anchorsSupported: true }).includes('anchors'));

const scaled = selectedCharacterScaleIndependent(
  [
    { instanceId: 'a', scale: 1, chestScale: 1, mode: 'sleep' },
    { instanceId: 'b', scale: 0.2, chestScale: 1.1, mode: 'awake' },
  ],
  'a',
  2.4
);
assert.equal(scaled[0].scale, 2.4);
assert.equal(scaled[1].scale, 0.2, 'scaling one character must not change another');
assert.equal(scaled[1].chestScale, 1.1);

console.log('vrPanelState tests passed');
