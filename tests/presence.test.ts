import assert from 'node:assert/strict';
import {
  closedEyeWeight,
  idleBreathSignal,
  presenceProfileForMode,
  shouldApplyIdleBreathing,
  stepBlinkCycle,
  stepFacialSleepWeight,
} from '../src/engine/presence';

const sleep = presenceProfileForMode('sleep');
assert.equal(sleep.facialSleep, true);
assert.equal(sleep.blinkEnabled, false);
assert.equal(sleep.gazeAllowed, false);
assert.equal(sleep.lookAtPlayerDefault, false);
assert.ok(sleep.relaxedWeight > 0.3);

const awake = presenceProfileForMode('awake');
assert.equal(awake.facialSleep, false);
assert.equal(awake.blinkEnabled, true);
assert.equal(awake.gazeAllowed, true);
assert.equal(awake.lookAtPlayerDefault, true);

for (const mode of ['motion_gravity', 'motion_float'] as const) {
  const profile = presenceProfileForMode(mode);
  assert.equal(profile.blinkEnabled, true);
  assert.equal(profile.gazeAllowed, true);
  assert.equal(profile.lookAtPlayerDefault, true);
  assert.equal(profile.breathingEnabled, true);
}

let sleepWeight = 0;
for (let i = 0; i < 20; i++) sleepWeight = stepFacialSleepWeight(sleepWeight, true, 0.05);
assert.ok(sleepWeight > 0.95, 'sleep transition must close the eyes');
for (let i = 0; i < 20; i++) sleepWeight = stepFacialSleepWeight(sleepWeight, false, 0.05);
assert.ok(sleepWeight < 0.05, 'waking must reopen the eyes');

assert.ok(closedEyeWeight(1, 0) > 0.9, 'sleep keeps eyelids closed');
assert.ok(closedEyeWeight(0, 0) < 0.05, 'awake rest keeps eyelids open');
assert.ok(closedEyeWeight(0, 0.95) > 0.9, 'awake blink still closes the eyes');

let blink = {
  blinkVal: 0,
  blinkClosing: false,
  nextBlinkAt: 1,
  doubleBlinkQueued: false,
};
blink = stepBlinkCycle(blink, 1.01, 0.016, true);
assert.equal(blink.blinkClosing, true);
blink = stepBlinkCycle(blink, 1.2, 0.2, true);
assert.ok(blink.blinkVal > 0.9);

const sleepingBlink = stepBlinkCycle(blink, 2, 0.05, false);
assert.equal(sleepingBlink.blinkClosing, false);

assert.equal(shouldApplyIdleBreathing(['leftUpperArm']), true);
assert.equal(shouldApplyIdleBreathing(['torso']), false);
assert.notEqual(
  idleBreathSignal(0.4, 0, awake),
  idleBreathSignal(0.4, 1.7, awake),
  'characters must not share one breathing phase'
);

console.log('presence tests passed');
