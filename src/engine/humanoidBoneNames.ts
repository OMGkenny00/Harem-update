export type HumanoidBoneSide = 'left' | 'right';

function leafBoneName(rawName: string): string {
  const parts = rawName.split(/[|:]/);
  return (parts[parts.length - 1] ?? rawName).trim().toLowerCase();
}

/**
 * Read the side explicitly encoded in common humanoid bone naming schemes.
 * Deliberately returns null for ambiguous names instead of guessing from a
 * substring such as the "r" in "shoulder".
 */
export function getHumanoidBoneSide(rawName: string): HumanoidBoneSide | null {
  const name = leafBoneName(rawName);
  const left =
    name.startsWith('left') ||
    name.startsWith('j_bip_l_') ||
    name.startsWith('j_adj_l_') ||
    name.startsWith('l_') ||
    name.startsWith('l-') ||
    name.startsWith('l.') ||
    /(?:^|[._\s-])left(?:$|[._\s-])/.test(name) ||
    /(?:^|[._\s-])l(?:$|[._\s-])/.test(name) ||
    name.includes('左');
  const right =
    name.startsWith('right') ||
    name.startsWith('j_bip_r_') ||
    name.startsWith('j_adj_r_') ||
    name.startsWith('r_') ||
    name.startsWith('r-') ||
    name.startsWith('r.') ||
    /(?:^|[._\s-])right(?:$|[._\s-])/.test(name) ||
    /(?:^|[._\s-])r(?:$|[._\s-])/.test(name) ||
    name.includes('右');

  // A name that somehow encodes both sides is ambiguous and must not be used.
  if (left === right) return null;
  return left ? 'left' : 'right';
}

/**
 * Normalize a bone label after stripping common rig and side prefixes.
 * Examples: "Left_elbow" -> "elbow", "j_bip_r_UpperArm" -> "upperarm",
 * and "Bip001 L ForeArm" -> "forearm".
 */
export function normalizeHumanoidBoneLabel(rawName: string): string {
  let name = leafBoneName(rawName)
    .replace(/^j_bip_[lr]_?/, '')
    .replace(/^j_adj_[lr]_?/, '')
    .replace(/^mixamorig[:_]?/, '')
    .replace(/^bip\d+[._\s-]*/, '')
    .replace(/^(?:left|right)[._\s-]*/, '')
    .replace(/^(?:l|r)[._\s-]+/, '')
    .replace(/[._\s-]+(?:left|right|l|r)$/, '')
    .replace(/[._\s-]+/g, '');

  return name
    .replace(/左|右/g, '')
    .replace(/(?:足首|足くび)/g, 'ankle')
    .replace(/(?:ひじ|肘)/g, 'elbow')
    .replace(/肩/g, 'shoulder')
    .replace(/腕/g, 'arm')
    .replace(/手首/g, 'wrist')
    .replace(/手/g, 'hand')
    .replace(/(?:膝|ひざ)/g, 'knee')
    .toLowerCase();
}


/**
 * Select a bone candidate using semantic specificity first, then the size of
 * its descendant chain. A tie is treated as ambiguous rather than depending
 * on traversal order (which can change when exporters reorder the hierarchy).
 */
export function selectBestHumanoidBoneCandidate<T>(
  candidates: Array<{ value: T; specificity: number; descendantCount: number }>
): T | null {
  if (candidates.length === 0) return null;
  const ranked = candidates.slice().sort(
    (a, b) =>
      b.specificity - a.specificity ||
      b.descendantCount - a.descendantCount
  );
  const best = ranked[0];
  const runnerUp = ranked[1];
  if (
    runnerUp &&
    runnerUp.specificity === best.specificity &&
    runnerUp.descendantCount === best.descendantCount
  ) {
    return null;
  }
  return best.value;
}


/**
 * Pick the best single skeleton for driving an avatar. Unity FBX exports can
 * contain several SkinnedMeshes with duplicated copies of the same named rig.
 * Mapping against every bone in the scene makes those copies look ambiguous.
 */
export function selectBestHumanoidSkeletonCandidate<T>(
  candidates: Array<{
    value: T;
    mappedRoleCount: number;
    isBodyMesh: boolean;
    vertexCount: number;
    boneCount: number;
    stableKey?: string;
  }>
): T | null {
  if (candidates.length === 0) return null;
  const ranked = candidates.slice().sort((a, b) =>
    b.mappedRoleCount - a.mappedRoleCount ||
    Number(b.isBodyMesh) - Number(a.isBodyMesh) ||
    b.vertexCount - a.vertexCount ||
    b.boneCount - a.boneCount ||
    (a.stableKey ?? '').localeCompare(b.stableKey ?? '')
  );
  const best = ranked[0];
  const runnerUp = ranked[1];
  if (
    runnerUp &&
    runnerUp.mappedRoleCount === best.mappedRoleCount &&
    runnerUp.isBodyMesh === best.isBodyMesh &&
    runnerUp.vertexCount === best.vertexCount &&
    runnerUp.boneCount === best.boneCount &&
    (runnerUp.stableKey ?? '') === (best.stableKey ?? '')
  ) {
    return null;
  }
  return best.value;
}
