import type { ImportedModelFormat } from '../types/sanctuary';

export interface UnityPackageImportReportAsset {
  name: string;
  format: ImportedModelFormat;
  byteLength: number;
  role: 'primary' | 'secondary';
}

export interface UnityPackageImportReport {
  version: 1;
  sourcePackage: string;
  importedAt: number;
  archiveEntryCount: number;
  indexedAssetCount: number;
  assetCountsByExtension: Record<string, number>;
  modelAssetCount: number;
  excludedUtilityModels: string[];
  utilityFilterFallbackUsed: boolean;
  excludedDuplicateModels: string[];
  excludedUnreferencedModels: string[];
  usedPrefabDependencyGraph: boolean;
  referencedModelGuidCount: number;
  selectedModelAssets: UnityPackageImportReportAsset[];
  avatarDescriptorFound: boolean;
  prefabCount: number;
  sceneCount: number;
  parsedMaterialCount: number;
  textureAssetsFound: number;
  textureAssetsRetained: number;
  controls: {
    total: number;
    vrchatMenu: number;
    modularAvatar: number;
    vrcFury: number;
    partialVrcFury: number;
  };
  warnings: string[];
}

export type UnityPackageImportReportInput = Omit<UnityPackageImportReport, 'version' | 'warnings'>;

/**
 * Build a compact, serializable report for one UnityPackage import.
 * The report intentionally contains names and counts only: never model or texture bytes.
 */
export function createUnityPackageImportReport(
  input: UnityPackageImportReportInput
): UnityPackageImportReport {
  const warnings: string[] = [];

  if (!input.avatarDescriptorFound) {
    warnings.push(
      'No VRChat avatar descriptor was found. The primary model was selected using fallback asset scoring.'
    );
  }

  if (
    input.modelAssetCount > 1 &&
    !input.usedPrefabDependencyGraph
  ) {
    warnings.push(
      'The active prefab dependency graph did not identify a model asset. Fallback scoring selected the package models.'
    );
  }

  if (input.utilityFilterFallbackUsed) {
    warnings.push(
      'The utility-model filter would have removed every model candidate, so the importer retained the full candidate set instead.'
    );
  }

  if (input.selectedModelAssets.length === 0) {
    warnings.push('No model assets were selected for import.');
  }

  if (input.controls.partialVrcFury > 0) {
    warnings.push(
      `${input.controls.partialVrcFury} VRCFury control(s) contain actions that the browser runtime does not support.`
    );
  }

  if (input.textureAssetsFound > 0 && input.textureAssetsRetained === 0) {
    warnings.push(
      'Texture assets were present in the package, but none were retained by the texture selection pass.'
    );
  }

  return {
    ...input,
    version: 1,
    assetCountsByExtension: Object.fromEntries(
      Object.entries(input.assetCountsByExtension).sort(([a], [b]) => a.localeCompare(b))
    ),
    warnings,
  };
}
