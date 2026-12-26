import assert from 'node:assert/strict';
import {
  formatBuildIdentityBadge,
  getBuildCommitHash,
  getInitializedSubsystems,
  markSubsystemInitialized,
} from '../src/engine/buildIdentity';

markSubsystemInitialized('diagnostics');
markSubsystemInitialized('ragdoll');
assert.ok(getInitializedSubsystems().includes('diagnostics'));
assert.ok(getInitializedSubsystems().includes('ragdoll'));
assert.equal(typeof getBuildCommitHash(), 'string');
assert.ok(getBuildCommitHash().length > 0);
assert.match(formatBuildIdentityBadge(), /^build /);
assert.match(formatBuildIdentityBadge(), /diagnostics/);

console.log('buildIdentity tests passed');
