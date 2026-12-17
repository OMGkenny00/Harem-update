export interface PackageModelAssetReference {
  guid: string;
}

export interface PrefabDependencyFilterResult<T extends PackageModelAssetReference> {
  included: T[];
  excluded: T[];
  usedDependencyGraph: boolean;
}

/**
 * A UnityPackage can contain unrelated FBXs, previews, animation-only rigs,
 * props and alternate avatar variants. When an active prefab references model
 * assets, only those referenced assets should be considered for assembly.
 *
 * Fall back to the full candidate set only when the prefab graph cannot resolve
 * any model asset GUID (older or incomplete packages).
 */
export function filterModelsByPrefabDependencies<T extends PackageModelAssetReference>(
  assets: T[],
  referencedModelGuids: ReadonlySet<string>
): PrefabDependencyFilterResult<T> {
  if (referencedModelGuids.size === 0) {
    return {
      included: assets.slice(),
      excluded: [],
      usedDependencyGraph: false,
    };
  }

  const included = assets.filter((asset) => referencedModelGuids.has(asset.guid));
  if (included.length === 0) {
    return {
      included: assets.slice(),
      excluded: [],
      usedDependencyGraph: false,
    };
  }

  const includedGuids = new Set(included.map((asset) => asset.guid));
  return {
    included,
    excluded: assets.filter((asset) => !includedGuids.has(asset.guid)),
    usedDependencyGraph: true,
  };
}
