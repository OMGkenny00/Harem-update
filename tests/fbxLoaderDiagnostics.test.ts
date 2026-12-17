import assert from 'node:assert/strict';
import {
  captureFbxLoaderWarnings,
  FBX_TRUNCATED_SKINNING_WARNING,
} from '../src/engine/fbxLoaderDiagnostics';

const originalWarn = console.warn;
const forwarded: unknown[][] = [];
console.warn = (...args: unknown[]) => forwarded.push(args);

try {
  const result = captureFbxLoaderWarnings(() => {
    console.warn(FBX_TRUNCATED_SKINNING_WARNING);
    console.warn('unrelated warning');
    console.warn(FBX_TRUNCATED_SKINNING_WARNING);
    return 'parsed';
  });

  assert.equal(result.value, 'parsed');
  assert.equal(result.truncatedInfluenceGeometryCount, 2);
  assert.equal(forwarded.length, 3);
  assert.equal(console.warn === originalWarn, false);
  console.log('FBX loader diagnostic capture tests passed.');
} finally {
  console.warn = originalWarn;
}
