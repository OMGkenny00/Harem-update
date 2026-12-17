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
  if (
    name.startsWith('left') ||
    name.startsWith('j_bip_l_') ||
    name.startsWith('j_adj_l_') ||
    name.startsWith('l_') ||
    name.startsWith('l-') ||
    name.startsWith('l.') ||
    /(?:^|[._\s-])left(?:$|[._\s-])/.test(name) ||
    /(?:^|[._\s-])l$/.test(name) ||
    name.includes('左')
  ) {
    return 'left';
  }
  if (
    name.startsWith('right') ||
    name.startsWith('j_bip_r_') ||
    name.startsWith('j_adj_r_') ||
    name.startsWith('r_') ||
    name.startsWith('r-') ||
    name.startsWith('r.') ||
    /(?:^|[._\s-])right(?:$|[._\s-])/.test(name) ||
    /(?:^|[._\s-])r$/.test(name) ||
    name.includes('右')
  ) {
    return 'right';
  }
  return null;
}

/** Remove side and rig prefixes so names like Left_elbow and j_bip_l_elbow
 * normalize to the same semantic token ("elbow").
 */
export function normalizeHumanoidBoneLabel(rawName: string): string {
  return leafBoneName(rawName)
    .replace(/^j_bip_[lr]_?/, '')
    .replace(/^j_adj_[lr]_?/, '')
    .replace(/^mixamorig[:_]?/, '')
    .replace(/^bip\d+[._\s-]*/, '')
    .replace(/^(?:left|right)/, '')
    .replace(/^(?:l|r)[._\s-]+/, '')
    .replace(/[._\s-]+(?:l|r)$/, '')
    .replace(/[._\s-]+/g, '')
    .toLowerCase();
}
