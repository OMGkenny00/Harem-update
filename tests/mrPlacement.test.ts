import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  allowedSurfaceKinds,
  fitScaleToCeiling,
  PlacementPlanner,
  placementPoseForMode,
  promptRoomCaptureIfNeeded,
  sessionCanCaptureRoom,
  type PlacementSurface,
} from '../src/engine/mrPlacement';
import { computeAnchorCorrection, sessionHasAnchors } from '../src/engine/mrAnchors';
import {
  blendLightIntensity,
  sessionHasLightEstimation,
} from '../src/engine/mrLighting';
import {
  clampPhysicsDelta,
  rankCharactersByDistance,
  SecondaryMotionClock,
  shouldUpdateSecondaryMotion,
  springInterval,
} from '../src/engine/mrRuntime';

assert.deepEqual(allowedSurfaceKinds(0.2, 'stand'), ['table', 'shelf', 'seat', 'bed', 'floor']);
assert.deepEqual(allowedSurfaceKinds(2.2, 'stand'), ['floor']);
assert.equal(placementPoseForMode('sit'), 'sit');
assert.equal(placementPoseForMode('lie_back'), 'lie');
assert.equal(placementPoseForMode('awake'), 'lie');

const openCeiling = fitScaleToCeiling(1, 1.65, 2.4);
assert.equal(openCeiling.suggestedPose, 'stand');
const lowCeiling = fitScaleToCeiling(2.4, 1.65, 2.2);
assert.ok(lowCeiling.suggestedPose === 'sit' || lowCeiling.suggestedPose === 'kneel');

const surfaces: PlacementSurface[] = [
  { id: 'floor', kind: 'floor', x: 0, y: 0, z: 0, halfU: 2.4, halfV: 2.4 },
  { id: 'couch', kind: 'seat', x: 0.8, y: 0.42, z: -0.4, halfU: 0.9, halfV: 0.45 },
];
const planner = new PlacementPlanner();
const user = new THREE.Vector3(0, 1.5, 0.6);
const first = planner.reserveSlot('a', 'stand', 1, user, surfaces);
const second = planner.reserveSlot('b', 'stand', 1, user, surfaces);
assert.ok(first && second);
assert.ok(
  first!.position.distanceTo(second!.position) > 0.2,
  'two characters must not reserve the same standing slot'
);
planner.releaseOwner('a');
assert.equal(planner.occupiedCount(), 1);

const tiny = planner.reserveSlot('tiny', 'stand', 0.2, user, surfaces);
assert.ok(tiny);
assert.equal(tiny!.surfaceId, 'couch', 'tiny characters should prefer a nearby seat/table');

const still = computeAnchorCorrection(
  new THREE.Vector3(0, 0.4, 0),
  new THREE.Quaternion(),
  new THREE.Vector3(0.001, 0.4, 0),
  new THREE.Quaternion()
);
assert.equal(still.apply, false, 'sub-deadband tracking noise must not move a pinned character');

const jump = computeAnchorCorrection(
  new THREE.Vector3(0, 0.4, 0),
  new THREE.Quaternion(),
  new THREE.Vector3(0.4, 0.4, 0),
  new THREE.Quaternion()
);
assert.equal(jump.apply, true);
assert.ok(jump.deltaPos.length() <= 0.05 + 1e-6, 'large relocalization must glide instead of snapping');

assert.equal(sessionHasAnchors({ enabledFeatures: ['anchors'] } as unknown as XRSession), typeof XRRigidTransform !== 'undefined');
assert.equal(sessionHasLightEstimation({ enabledFeatures: ['local-floor'] } as unknown as XRSession), false);
assert.equal(sessionCanCaptureRoom({} as XRSession), false);
assert.equal(await promptRoomCaptureIfNeeded({} as XRSession, false), false);
assert.equal(await promptRoomCaptureIfNeeded({ initiateRoomCapture: async () => undefined } as unknown as XRSession, true), false);

assert.equal(clampPhysicsDelta(0.08), 1 / 30);
assert.equal(springInterval(0, 4, true), 1);
assert.equal(springInterval(2, 4, true), 4);
assert.equal(springInterval(1, 1, false), 6);
assert.equal(shouldUpdateSecondaryMotion(4, 0, 4, true), true);
assert.equal(shouldUpdateSecondaryMotion(1, 2, 4, true), false);

const ranks = rankCharactersByDistance(
  [
    { id: 'far', x: 4, z: 0 },
    { id: 'near', x: 0.4, z: 0 },
  ],
  0,
  0
);
assert.equal(ranks.get('near')?.rank, 0);
assert.equal(ranks.get('far')?.rank, 1);

const clock = new SecondaryMotionClock();
assert.equal(clock.consumeDelta('a', 0.016, false), null);
const flushed = clock.consumeDelta('a', 0.016, true);
assert.ok(flushed != null && Math.abs(flushed - 0.032) < 1e-6);

assert.equal(blendLightIntensity(2, 4, 0.5, 1.2, 3.2), 3);
assert.equal(blendLightIntensity(2, 8, 1, 1.2, 3.2), 3.2);

console.log('mrPlacement tests passed');
