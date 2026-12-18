import assert from 'node:assert/strict';
import { isUsableFrameInterval } from '../src/engine/diagnostics';

assert.equal(isUsableFrameInterval(16.7, true), true);
assert.equal(isUsableFrameInterval(33.3, true), true);
assert.equal(isUsableFrameInterval(999, true), true);
assert.equal(isUsableFrameInterval(1000, true), true);

// Browser suspension and XR lifecycle gaps must not be reported as frame time.
assert.equal(isUsableFrameInterval(1000.1, true), false);
assert.equal(isUsableFrameInterval(27039, true), false);
assert.equal(isUsableFrameInterval(689766.8, true), false);
assert.equal(isUsableFrameInterval(16.7, false), false);
assert.equal(isUsableFrameInterval(0, true), false);
assert.equal(isUsableFrameInterval(-1, true), false);
assert.equal(isUsableFrameInterval(Number.NaN, true), false);

console.log('Frame timing filter tests passed.');
