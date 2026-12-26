import type { CharacterPhysicsMode } from '../types/sanctuary';
import { isFacialSleepMode, shouldLookAtPlayerByDefault } from './sandboxFeatures';

export interface PresenceProfile {
  facialSleep: boolean;
  blinkEnabled: boolean;
  gazeAllowed: boolean;
  lookAtPlayerDefault: boolean;
  breathingEnabled: boolean;
  breathingRate: number;
  breathingAmplitude: number;
  relaxedWeight: number;
}

export interface BlinkCycleState {
  blinkVal: number;
  blinkClosing: boolean;
  nextBlinkAt: number;
  doubleBlinkQueued: boolean;
}

const SLEEP_EYE_CLOSE = 0.95;

export function presenceProfileForMode(mode: CharacterPhysicsMode): PresenceProfile {
  if (isFacialSleepMode(mode)) {
    return {
      facialSleep: true,
      blinkEnabled: false,
      gazeAllowed: false,
      lookAtPlayerDefault: false,
      breathingEnabled: true,
      breathingRate: 0.82,
      breathingAmplitude: 0.55,
      relaxedWeight: 0.46,
    };
  }

  const awakeLike =
    mode === 'awake' || mode === 'motion_gravity' || mode === 'motion_float';
  return {
    facialSleep: false,
    blinkEnabled: true,
    gazeAllowed: true,
    lookAtPlayerDefault: shouldLookAtPlayerByDefault(mode),
    breathingEnabled: true,
    breathingRate: mode === 'awake' ? 1.05 : 1.25,
    breathingAmplitude: mode === 'awake' ? 0.72 : awakeLike ? 1 : 0.88,
    relaxedWeight: 0.14,
  };
}

export function stepFacialSleepWeight(
  current: number,
  sleeping: boolean,
  delta: number
): number {
  const target = sleeping ? 1 : 0;
  const speed = sleeping ? 3.4 : 4.8;
  const next = current + (target - current) * Math.min(1, Math.max(0, delta) * speed);
  return Math.abs(next - target) < 0.012 ? target : Math.max(0, Math.min(1, next));
}

export function closedEyeWeight(sleepWeight: number, blinkVal: number): number {
  const sleepClose = Math.max(0, Math.min(1, sleepWeight)) * SLEEP_EYE_CLOSE;
  return Math.max(sleepClose, Math.max(0, Math.min(SLEEP_EYE_CLOSE, blinkVal)));
}

export function stepBlinkCycle(
  state: BlinkCycleState,
  elapsed: number,
  delta: number,
  blinkEnabled: boolean
): BlinkCycleState {
  if (!blinkEnabled) {
    return {
      blinkVal: Math.max(0, state.blinkVal - delta * 9),
      blinkClosing: false,
      nextBlinkAt: elapsed + 1.6,
      doubleBlinkQueued: false,
    };
  }

  let { blinkVal, blinkClosing, nextBlinkAt, doubleBlinkQueued } = state;
  if (nextBlinkAt < 0) {
    nextBlinkAt = elapsed + 1.4;
  }

  if (blinkClosing) {
    blinkVal = Math.min(SLEEP_EYE_CLOSE, blinkVal + delta * 14);
    if (blinkVal >= 0.94) {
      blinkClosing = false;
      nextBlinkAt = elapsed + (doubleBlinkQueued ? 0.14 : 2.8);
      doubleBlinkQueued = !doubleBlinkQueued;
    }
  } else if (elapsed >= nextBlinkAt) {
    blinkClosing = true;
  } else if (blinkVal > 0) {
    blinkVal = Math.max(0, blinkVal - delta * 9);
  }

  return { blinkVal, blinkClosing, nextBlinkAt, doubleBlinkQueued };
}

export function idleBreathSignal(
  elapsed: number,
  phaseOffset: number,
  profile: PresenceProfile
): number {
  if (!profile.breathingEnabled) return 0;
  return Math.sin(elapsed * profile.breathingRate + phaseOffset) * profile.breathingAmplitude;
}

export function presencePhaseOffset(instanceId: string): number {
  let hash = 0;
  for (let i = 0; i < instanceId.length; i++) {
    hash = (hash * 33 + instanceId.charCodeAt(i)) % 6283;
  }
  return hash / 1000;
}

export function shouldApplyIdleBreathing(grabbedParts: Iterable<string>): boolean {
  for (const part of grabbedParts) {
    if (part === 'torso' || part === 'pelvis' || part === 'head') return false;
  }
  return true;
}
