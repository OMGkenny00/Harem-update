import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  applyDepthOcclusionPreference,
  buildXrSessionInit,
  hardenDepthOcclusionMesh,
  requestXrSessionWithDepthFallback,
  sessionHasDepthSensing,
  XR_DEPTH_SENSING_FEATURE,
} from '../src/engine/xrDepthOcclusion';

const withDepth = buildXrSessionInit(true);
assert.ok(withDepth.optionalFeatures?.includes(XR_DEPTH_SENSING_FEATURE));
assert.deepEqual(withDepth.depthSensing?.usagePreference, ['gpu-optimized', 'cpu-optimized']);
assert.ok(withDepth.optionalFeatures?.includes('mesh-detection'));
assert.ok(withDepth.optionalFeatures?.includes('anchors'));
assert.ok(withDepth.optionalFeatures?.includes('light-estimation'));

const withoutDepth = buildXrSessionInit(false);
assert.equal(withoutDepth.optionalFeatures?.includes(XR_DEPTH_SENSING_FEATURE), false);
assert.equal(withoutDepth.depthSensing, undefined);

const mesh = new THREE.Mesh(
  new THREE.PlaneGeometry(2, 2),
  new THREE.ShaderMaterial({ colorWrite: true, depthWrite: false })
);
assert.equal(hardenDepthOcclusionMesh(mesh), true);
const hardened = mesh.material as THREE.ShaderMaterial;
assert.equal(hardened.colorWrite, false, 'depth mesh must not paint over passthrough');
assert.equal(hardened.depthWrite, true, 'depth mesh must write real-world depth');
assert.equal(mesh.userData.__sanctuaryDepthOccluder, true);
assert.equal(hardenDepthOcclusionMesh(null), false);
assert.equal(applyDepthOcclusionPreference(mesh, false), true);
assert.equal(mesh.visible, false, 'A/B toggle must hide the occlusion mesh');
assert.equal(applyDepthOcclusionPreference(mesh, true), true);
assert.equal(mesh.visible, true, 're-enabling occlusion must restore the depth mesh');
assert.equal((mesh.material as THREE.ShaderMaterial).colorWrite, false);

assert.equal(
  sessionHasDepthSensing({ enabledFeatures: ['depth-sensing', 'local-floor'] } as unknown as XRSession),
  true
);
assert.equal(sessionHasDepthSensing({ enabledFeatures: ['local-floor'] } as unknown as XRSession), false);

const fakeSession = { id: 'session' } as unknown as XRSession;
let calls = 0;
const fallback = await requestXrSessionWithDepthFallback(async (_mode, init) => {
  calls += 1;
  if (init.optionalFeatures?.includes('depth-sensing')) {
    throw new Error('depth-sensing rejected');
  }
  return fakeSession;
}, 'immersive-ar');
assert.equal(calls, 2);
assert.equal(fallback.session, fakeSession);
assert.equal(fallback.depthSensingRequested, false);

let permissionCalls = 0;
await assert.rejects(
  () =>
    requestXrSessionWithDepthFallback(async () => {
      permissionCalls += 1;
      const err = new Error('denied') as Error & { name: string };
      err.name = 'NotAllowedError';
      throw err;
    }, 'immersive-ar'),
  /denied/
);
assert.equal(permissionCalls, 1, 'permission errors must not retry without depth');

let vrCalls = 0;
const vrSession = await requestXrSessionWithDepthFallback(async (_mode, init) => {
  vrCalls += 1;
  assert.equal(init.optionalFeatures?.includes('depth-sensing'), false);
  return fakeSession;
}, 'immersive-vr');
assert.equal(vrCalls, 1);
assert.equal(vrSession.depthSensingRequested, false);

console.log('xrDepthOcclusion tests passed');
