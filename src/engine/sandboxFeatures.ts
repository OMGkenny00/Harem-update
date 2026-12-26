import type { CharacterPhysicsMode } from '../types/sanctuary';

export const CHARACTER_SCALE_MIN = 0.25;
export const CHARACTER_SCALE_MAX = 1.4;
export const CHEST_SCALE_MIN = 0.7;
export const CHEST_SCALE_MAX = 1.45;

export function clampCharacterScale(value: number): number {
  return Math.max(CHARACTER_SCALE_MIN, Math.min(CHARACTER_SCALE_MAX, value));
}

export function clampChestScale(value: number): number {
  return Math.max(CHEST_SCALE_MIN, Math.min(CHEST_SCALE_MAX, value));
}

/** Sleep and Awake are the two dynamic ragdoll states. Motion modes remain pose-driven. */
export function usesDynamicRagdoll(mode: CharacterPhysicsMode): boolean {
  return mode === 'sleep' || mode === 'awake';
}

/** Facial sleep closes gaze tracking. Other modes keep the eyes available. */
export function isFacialSleepMode(mode: CharacterPhysicsMode): boolean {
  return mode === 'sleep';
}

/** Zero-gravity motion only accepts waist / move-ring grabs. */
export function isWaistOnlyGrabMode(mode: CharacterPhysicsMode): boolean {
  return mode === 'motion_float';
}

export function shouldLookAtPlayerByDefault(mode: CharacterPhysicsMode): boolean {
  return mode === 'awake' || mode === 'motion_gravity' || mode === 'motion_float';
}

export const SANDBOX_MOTION_MODES: Array<{ id: CharacterPhysicsMode; label: string }> = [
  { id: 'sleep', label: 'Sleep' },
  { id: 'awake', label: 'Awake' },
  { id: 'motion_gravity', label: 'Motion + Gravity' },
  { id: 'motion_float', label: 'Motion No Gravity' },
];
