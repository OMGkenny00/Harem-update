import assert from 'node:assert/strict';
import {
  filterModelsByPrefabDependencies,
  isLikelyAvatarBodyCandidate,
  scorePackageAssetNameAffinity,\n  selectExtraModelsForRuntimeParsing,
} from '../src/engine/unityPackageAssetSelection';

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
assert.deepEqual(selected.retainedUnreferenced, []);

const incompleteGraph = filterModelsByPrefabDependencies(models, new Set(['not-in-package']));
assert.equal(incompleteGraph.usedDependencyGraph, false);
assert.deepEqual(incompleteGraph.included, models);
assert.deepEqual(incompleteGraph.excluded, []);
assert.deepEqual(incompleteGraph.retainedUnreferenced, []);

const noGraph = filterModelsByPrefabDependencies(models, new Set());
assert.equal(noGraph.usedDependencyGraph, false);
assert.deepEqual(noGraph.included, models);

// Regression: the active prefab references MOTH optil, but the package-named
// Aruna Quest FBX is the actual body and must remain available for body scoring.
const avatarPackageModels = [
  { guid: 'moth', name: 'MOTH optil' },
  { guid: 'aruna', name: 'aruna quest' },
  { guid: 'helper', name: 'GoBone' },
];
const bodyCandidateSelection = filterModelsByPrefabDependencies(
  avatarPackageModels,
  new Set(['moth']),
  (asset) =>
    isLikelyAvatarBodyCandidate({
      packageName: 'ARUNA QUEST FIX.unitypackage',
      assetName: asset.name,
      referenced: asset.guid === 'moth',
      referenceCount: 1,
      canonicalHumanoidBoneCount: asset.guid === 'moth' ? 3 : 0,
      explicitBodyName: false,
      addonName: false,
    })
);
assert.equal(bodyCandidateSelection.usedDependencyGraph, true);
assert.deepEqual(
  bodyCandidateSelection.included.map((asset) => asset.name),
  ['MOTH optil', 'aruna quest']
);
assert.deepEqual(bodyCandidateSelection.excluded.map((asset) => asset.name), ['GoBone']);
assert.deepEqual(
  bodyCandidateSelection.retainedUnreferenced.map((asset) => asset.name),
  ['aruna quest']
);

assert.equal(
  scorePackageAssetNameAffinity('ARUNA QUEST FIX.unitypackage', 'aruna quest'),
  1
);
assert.equal(
  scorePackageAssetNameAffinity('ARUNA QUEST FIX.unitypackage', 'MOTH optil'),
  0
);
assert.equal(
  isLikelyAvatarBodyCandidate({
    packageName: 'ARUNA QUEST FIX.unitypackage',
    assetName: 'aruna quest',
    referenced: false,
    referenceCount: 1,
    canonicalHumanoidBoneCount: 0,
    explicitBodyName: false,
    addonName: false,
  }),
  true
);
assert.equal(
  isLikelyAvatarBodyCandidate({
    packageName: 'ARUNA QUEST FIX.unitypackage',
    assetName: 'long hair',
    referenced: false,
    referenceCount: 1,
    canonicalHumanoidBoneCount: 0,
    explicitBodyName: false,
    addonName: true,
  }),
  false
);

console.log('UnityPackage prefab dependency and body-candidate selection tests passed.');


// A package-matched, explicitly classified primary lets us skip only alternate
// body candidates. Attachments still parse, and ambiguous/legacy records retain
// the previous full parsing behavior.
const runtimeParts = [
  { name: 'MOTH optil', role: 'body-candidate' },
  { name: 'Hair accessory', role: 'attachment' },
  { name: 'Legacy unknown' },
];
const strongPrimaryParts = selectExtraModelsForRuntimeParsing(
  'ARUNA QUEST FIX.unitypackage',
  'aruna quest',
  'body-candidate',
  runtimeParts
);
assert.deepEqual(strongPrimaryParts.parse.map((part) => part.name), [
  'Hair accessory',
  'Legacy unknown',
]);
assert.deepEqual(
  strongPrimaryParts.skippedBodyCandidates.map((part) => part.name),
  ['MOTH optil']
);

const ambiguousPrimaryParts = selectExtraModelsForRuntimeParsing(
  'ARUNA QUEST FIX.unitypackage',
  'unrelated export',
  'body-candidate',
  runtimeParts
);
assert.deepEqual(ambiguousPrimaryParts.parse, runtimeParts);
assert.deepEqual(ambiguousPrimaryParts.skippedBodyCandidates, []);

const unclassifiedPrimaryParts = selectExtraModelsForRuntimeParsing(
  'ARUNA QUEST FIX.unitypackage',
  'aruna quest',
  undefined,
  runtimeParts
);
assert.deepEqual(unclassifiedPrimaryParts.parse, runtimeParts);
