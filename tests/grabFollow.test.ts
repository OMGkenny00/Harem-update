import assert from 'node:assert/strict';
import {
  clothReanchorDistance,
  clothTargetLength,
  grabFollowMaxSpeed,
  grabFollowStiffness,
  shouldReanchorClothTip,
  shouldResetClothRootVelocity,
} from '../src/engine/grabFollow';
import { isWaistOnlyGrabMode, usesDynamicRagdoll } from '../src/engine/sandboxFeatures';

assert.ok(clothTargetLength(0.2, 0.1) < clothTargetLength(0.2, 1));
assert.ok(clothReanchorDistance(0.18, 1, true) < clothReanchorDistance(0.18, 1, false));
assert.equal(
  shouldReanchorClothTip({ boneLen: 0.18, scale: 1, grabbing: true, tipDistance: 0.5 }),
  true,
  'grabbed clothing must snap back instead of lagging behind the body'
);
assert.equal(
  shouldReanchorClothTip({ boneLen: 0.18, scale: 1, grabbing: false, tipDistance: 0.2 }),
  false
);
assert.equal(shouldResetClothRootVelocity(0.2, 1, true), true);
assert.equal(shouldResetClothRootVelocity(0.01, 1, false), false);

assert.ok(grabFollowStiffness(0.1) > grabFollowStiffness(2.4), 'tiny grabs should track more tightly');
assert.ok(grabFollowMaxSpeed(2.4) > grabFollowMaxSpeed(0.2));

assert.equal(isWaistOnlyGrabMode('motion_float'), true);
assert.equal(isWaistOnlyGrabMode('sleep'), false);
assert.equal(usesDynamicRagdoll('awake'), true);
assert.equal(usesDynamicRagdoll('motion_gravity'), false);

console.log('grabFollow tests passed');
