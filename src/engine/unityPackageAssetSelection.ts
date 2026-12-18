export interface PackageModelAssetReference {
  guid: string;
}

export interface PrefabDependencyFilterResult<T extends PackageModelAssetReference> {
  included: T[];
  excluded: T[];
  retainedUnreferenced: T[];
  usedDependencyGraph: boolean;
}

export interface AvatarBodyCandidateSignals {
  packageName: string;
  assetName: string;
  referenced: boolean;
  referenceCount: number;
  canonicalHumanoidBoneCount: number;
  explicitBodyName: boolean;
  addonName: boolean;
}

const NON_IDENTIFYING_NAME_TOKENS = new Set([
  'avatar',
  'backup',
  'character',
  'copy',
  'duplicate',
  'export',
  'exported',
  'fbx',
  'final',
  'fix',
  'fixed',
  'latest',
  'mesh',
  'model',
  'new',
  'old',
  'optimized',
  'optimised',
  'unitypackage',
  'version',
]);

function nameTokens(value: string): string[] {
  const leaf = value.replace(/\\/g, '/').split('/').pop() ?? value;
  const stem = leaf.replace(/\.[^.]+$/, '');
  return stem
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (token) =>
        token.length >= 3 && !NON_IDENTIFYING_NAME_TOKENS.has(token)
    );
}

/**
 * Returns a 0..1 name-affinity score. This is deliberately a supporting signal:
 * package names often resemble their main FBX, but they are not authoritative.
 */
export function scorePackageAssetNameAffinity(
  packageName: string,
  assetName: string
): number {
  const packageTokens = nameTokens(packageName);
  const assetTokens = nameTokens(assetName);
  if (packageTokens.length === 0 || assetTokens.length === 0) return 0;

  const packageKey = packageTokens.join('');
  const assetKey = assetTokens.join('');

  if (assetKey.length >= 5 && packageKey.startsWith(assetKey)) {
    return Math.min(1, assetKey.length / packageKey.length);
  }
  if (packageKey.length >= 5 && assetKey.startsWith(packageKey)) {
    return Math.min(1, packageKey.length / assetKey.length);
  }

  const matchingTokens = assetTokens.filter((token) =>
    packageTokens.includes(token)
  ).length;
  return matchingTokens / assetTokens.length;
}

/**
 * A package's active prefab dependency graph is valuable, but can be incomplete
 * or point at a helper/alternate FBX instead of the actual body. Retain a
 * plausible body candidate outside the graph so the runtime can compare its
 * real mesh anatomy and skeleton before choosing the primary avatar.
 */
export function isLikelyAvatarBodyCandidate(
  signals: AvatarBodyCandidateSignals
): boolean {
  if (signals.addonName) return false;
  if (signals.explicitBodyName) return true;
  if (scorePackageAssetNameAffinity(signals.packageName, signals.assetName) >= 0.65) {
    return true;
  }
  if (signals.canonicalHumanoidBoneCount >= 3) return true;

  // A lone non-addon model referenced by the avatar descriptor is the best
  // available base candidate even when its importer metadata is sparse.
  return signals.referenced && signals.referenceCount === 1;
}

/**
 * A UnityPackage can contain unrelated FBXs, previews, animation-only rigs,
 * props and alternate avatar variants. Assets referenced by the active prefab
 * remain included. A caller may additionally preserve unreferenced body
 * candidates; unrelated unreferenced assets stay excluded.
 */
export function filterModelsByPrefabDependencies<
  T extends PackageModelAssetReference,
>(
  assets: T[],
  referencedModelGuids: ReadonlySet<string>,
  retainUnreferencedCandidate?: (asset: T) => boolean
): PrefabDependencyFilterResult<T> {
  if (referencedModelGuids.size === 0) {
    return {
      included: assets.slice(),
      excluded: [],
      retainedUnreferenced: [],
      usedDependencyGraph: false,
    };
  }

  const referenced = assets.filter((asset) =>
    referencedModelGuids.has(asset.guid)
  );
  if (referenced.length === 0) {
    return {
      included: assets.slice(),
      excluded: [],
      retainedUnreferenced: [],
      usedDependencyGraph: false,
    };
  }

  const referencedGuids = new Set(referenced.map((asset) => asset.guid));
  const retainedUnreferenced = assets.filter(
    (asset) =>
      !referencedGuids.has(asset.guid) &&
      Boolean(retainUnreferencedCandidate?.(asset))
  );
  const includedGuids = new Set([
    ...referencedGuids,
    ...retainedUnreferenced.map((asset) => asset.guid),
  ]);

  return {
    included: [
      ...referenced,
      ...retainedUnreferenced,
    ],
    excluded: assets.filter((asset) => !includedGuids.has(asset.guid)),
    retainedUnreferenced,
    usedDependencyGraph: true,
  };
}


/**
 * Avoid parsing alternate body candidates when import-time metadata already
 * identifies a strong package-matched primary. Attachments and legacy records
 * remain on the normal parsing path so composition and fallback behavior are
 * preserved.
 */
export function selectExtraModelsForRuntimeParsing<T extends { name: string; role?: string }>(
  packageName: string,
  primaryAssetName: string,
  primaryRole: string | undefined,
  extraModels: T[]
): { parse: T[]; skippedBodyCandidates: T[] } {
  const hasStrongPrimary =
    primaryRole === 'body-candidate' &&
    scorePackageAssetNameAffinity(packageName, primaryAssetName) >= 0.65;

  if (!hasStrongPrimary) {
    return { parse: extraModels.slice(), skippedBodyCandidates: [] };
  }

  const skippedBodyCandidates = extraModels.filter(
    (model) => model.role === 'body-candidate'
  );
  return {
    parse: extraModels.filter((model) => model.role !== 'body-candidate'),
    skippedBodyCandidates,
  };
}
