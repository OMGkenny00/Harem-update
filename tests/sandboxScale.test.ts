import assert from 'node:assert/strict';
import {
  CHARACTER_SCALE_MAX,
  CHARACTER_SCALE_MIN,
  clampCharacterScale,
  classifyCharacterScale,
  maxGrabHeight,
  minCharacterSupportY,
} from '../src/engine/sandboxFeatures';

assert.equal(CHARACTER_SCALE_MIN, 0.08);
assert.equal(CHARACTER_SCALE_MAX, 2.8);
assert.equal(clampCharacterScale(0.01), 0.08);
assert.equal(clampCharacterScale(4), 2.8);
assert.equal(clampCharacterScale(1), 1);

assert.equal(classifyCharacterScale(0.12), 'tiny');
assert.equal(classifyCharacterScale(0.45), 'tiny');
assert.equal(classifyCharacterScale(1), 'normal');
assert.equal(classifyCharacterScale(1.7), 'giant');
assert.equal(classifyCharacterScale(2.5), 'giant');

assert.ok(minCharacterSupportY(0.08) < 0.02, 'tiny characters must not be held 4cm above a surface');
assert.ok(minCharacterSupportY(1) >= 0.02);
assert.ok(maxGrabHeight(2.8) > 2.25, 'giant characters need a taller grab ceiling');
assert.equal(maxGrabHeight(1), 2.5);

console.log('sandboxScale tests passed');
