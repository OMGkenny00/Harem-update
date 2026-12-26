export type ClothFollowSample = {
  boneLen: number;
  scale: number;
  grabbing: boolean;
  tipDistance: number;
};

export function clothTargetLength(boneLen: number, scale: number): number {
  return Math.max(0.004, boneLen * Math.max(0.05, scale));
}

export function clothReanchorDistance(boneLen: number, scale: number, grabbing: boolean): number {
  const targetLen = clothTargetLength(boneLen, scale);
  if (grabbing) return Math.max(0.035 * Math.max(scale, 0.2), targetLen * 2.15);
  return Math.max(0.18 * Math.max(scale, 0.25), targetLen * 6);
}

export function shouldReanchorClothTip(sample: ClothFollowSample): boolean {
  return sample.tipDistance > clothReanchorDistance(sample.boneLen, sample.scale, sample.grabbing);
}

export function clothRootTeleportDistance(scale: number, grabbing: boolean): number {
  const base = grabbing ? 0.045 : 0.12;
  return Math.max(0.012, base * Math.max(0.2, scale));
}

export function shouldResetClothRootVelocity(
  rootDelta: number,
  scale: number,
  grabbing: boolean
): boolean {
  return rootDelta > clothRootTeleportDistance(scale, grabbing);
}

export function grabFollowStiffness(scale: number): number {
  const clamped = Math.max(0.08, Math.min(3.2, scale));
  return 14 / Math.sqrt(clamped);
}

export function grabFollowMaxSpeed(scale: number): number {
  return Math.max(2.4, Math.min(9.5, 5.5 * Math.sqrt(Math.max(0.12, scale))));
}
