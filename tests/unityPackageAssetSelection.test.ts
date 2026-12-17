import assert from 'node:assert/strict';
import { filterModelsByPrefabDependencies } from '../src/engine/unityPackageAssetSelection';

const models = [
  { guid: 'body', name: 'PINKBAT' },
  { guid: 'helper', name: 'GoBone' },
  { guid: 'logo', name: 'GoLogo' },
];

const selected = filterModelsByPrefabDependencies(
  models,
  new Set(['body', 'textures', 'materials'])
);
assert.equal(selected.usedDependencyGraph, true);
assert.deepEqual(selected.included.map((asset) => asset.name), ['PINKBAT']);
assert.deepEqual(selected.excluded.map((asset) => asset.name), ['GoBone', 'GoLogo']);

const incompleteGraph = filterModelsByPrefabDependencies(models, new Set(['not-in-package']));
assert.equal(incompleteGraph.usedDependencyGraph, false);
assert.deepEqual(incompleteGraph.included, models);
assert.deepEqual(incompleteGraph.excluded, []);

const noGraph = filterModelsByPrefabDependencies(models, new Set());
assert.equal(noGraph.usedDependencyGraph, false);
assert.deepEqual(noGraph.included, models);

console.log('UnityPackage prefab dependency selection tests passed.');
