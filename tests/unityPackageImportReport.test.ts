import assert from 'node:assert/strict';
import { createUnityPackageImportReport } from '../src/engine/unityPackageImportReport';

const cleanReport = createUnityPackageImportReport({
  sourcePackage: 'Avatar.unitypackage',
  importedAt: 123,
  archiveEntryCount: 48,
  indexedAssetCount: 12,
  assetCountsByExtension: { prefab: 1, fbx: 2, png: 3 },
  modelAssetCount: 2,
  excludedUtilityModels: ['Preview.fbx'],
  utilityFilterFallbackUsed: false,
  excludedDuplicateModels: [],
  excludedUnreferencedModels: ['OldBody.fbx'],
  usedPrefabDependencyGraph: true,
  referencedModelGuidCount: 3,
  selectedModelAssets: [
    { name: 'AvatarBody', format: 'fbx', byteLength: 4096, role: 'primary' },
    { name: 'Jacket', format: 'fbx', byteLength: 2048, role: 'secondary' },
  ],
  avatarDescriptorFound: true,
  prefabCount: 1,
  sceneCount: 0,
  parsedMaterialCount: 4,
  textureAssetsFound: 3,
  textureAssetsRetained: 3,
  controls: {
    total: 8,
    vrchatMenu: 2,
    modularAvatar: 1,
    vrcFury: 5,
    partialVrcFury: 0,
  },
});

assert.equal(cleanReport.version, 1);
assert.deepEqual(cleanReport.warnings, []);
assert.deepEqual(Object.keys(cleanReport.assetCountsByExtension), ['fbx', 'png', 'prefab']);
assert.equal(cleanReport.selectedModelAssets[0].role, 'primary');

const warningReport = createUnityPackageImportReport({
  sourcePackage: 'Incomplete.unitypackage',
  importedAt: 456,
  archiveEntryCount: 20,
  indexedAssetCount: 6,
  assetCountsByExtension: { fbx: 2, png: 4 },
  modelAssetCount: 2,
  excludedUtilityModels: [],
  utilityFilterFallbackUsed: true,
  excludedDuplicateModels: ['BodyCopy.fbx'],
  excludedUnreferencedModels: [],
  usedPrefabDependencyGraph: false,
  referencedModelGuidCount: 0,
  selectedModelAssets: [
    { name: 'Body', format: 'fbx', byteLength: 1024, role: 'primary' },
  ],
  avatarDescriptorFound: false,
  prefabCount: 0,
  sceneCount: 0,
  parsedMaterialCount: 0,
  textureAssetsFound: 4,
  textureAssetsRetained: 0,
  controls: {
    total: 3,
    vrchatMenu: 0,
    modularAvatar: 0,
    vrcFury: 3,
    partialVrcFury: 2,
  },
});

assert.equal(warningReport.warnings.length, 5);
assert.ok(warningReport.warnings.some((warning) => warning.includes('No VRChat avatar descriptor')));
assert.ok(warningReport.warnings.some((warning) => warning.includes('dependency graph')));
assert.ok(warningReport.warnings.some((warning) => warning.includes('utility-model filter')));
assert.ok(warningReport.warnings.some((warning) => warning.includes('VRCFury control')));
assert.ok(warningReport.warnings.some((warning) => warning.includes('Texture assets')));

console.log('UnityPackage import report tests passed.');
