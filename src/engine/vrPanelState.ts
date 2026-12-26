import type { CharacterPhysicsMode, SpawnedCharacterInfo } from '../types/sanctuary';
import {
  CHARACTER_SCALE_MAX,
  CHARACTER_SCALE_MIN,
  CHEST_SCALE_MAX,
  CHEST_SCALE_MIN,
  SANDBOX_MOTION_MODES,
  clampCharacterScale,
  clampChestScale,
} from './sandboxFeatures';
import { MAX_SPAWNED_CHARACTERS } from './sceneInteraction';

export interface VrPanelRuntimeState {
  spawnedCount: number;
  maxSpawned: number;
  depthSensingSupported: boolean;
  depthOcclusionEnabled: boolean;
  roomScanAvailable: boolean;
  roomCaptureAvailable: boolean;
  anchorsSupported: boolean;
}

export const DEFAULT_VR_PANEL_RUNTIME: VrPanelRuntimeState = {
  spawnedCount: 0,
  maxSpawned: MAX_SPAWNED_CHARACTERS,
  depthSensingSupported: false,
  depthOcclusionEnabled: false,
  roomScanAvailable: false,
  roomCaptureAvailable: false,
  anchorsSupported: false,
};

export const CHARACTER_SCALE_STEP = 0.1;
export const CHEST_SCALE_STEP = 0.05;

export function canSpawnAnotherCharacter(
  spawnedCount: number,
  maxSpawned = MAX_SPAWNED_CHARACTERS
): boolean {
  return spawnedCount < maxSpawned;
}

export function spawnCapacityLabel(
  spawnedCount: number,
  maxSpawned = MAX_SPAWNED_CHARACTERS
): string {
  return `Characters ${spawnedCount}/${maxSpawned}`;
}

export function characterScaleFromSlider(normalized: number): number {
  const t = Math.max(0, Math.min(1, normalized));
  return clampCharacterScale(
    CHARACTER_SCALE_MIN + t * (CHARACTER_SCALE_MAX - CHARACTER_SCALE_MIN)
  );
}

export function sliderFromCharacterScale(scale: number): number {
  const clamped = clampCharacterScale(scale);
  return (clamped - CHARACTER_SCALE_MIN) / (CHARACTER_SCALE_MAX - CHARACTER_SCALE_MIN);
}

export function chestScaleFromSlider(normalized: number): number {
  const t = Math.max(0, Math.min(1, normalized));
  return clampChestScale(CHEST_SCALE_MIN + t * (CHEST_SCALE_MAX - CHEST_SCALE_MIN));
}

export function sliderFromChestScale(scale: number): number {
  const clamped = clampChestScale(scale);
  return (clamped - CHEST_SCALE_MIN) / (CHEST_SCALE_MAX - CHEST_SCALE_MIN);
}

export function cycleSelectedInstanceId(
  spawned: Array<Pick<SpawnedCharacterInfo, 'instanceId'>>,
  selectedInstanceId: string | null,
  direction: -1 | 1
): string | null {
  if (spawned.length === 0) return null;
  const currentIndex = Math.max(
    0,
    spawned.findIndex((entry) => entry.instanceId === selectedInstanceId)
  );
  const nextIndex = (currentIndex + direction + spawned.length) % spawned.length;
  return spawned[nextIndex]?.instanceId ?? spawned[0].instanceId;
}

export function depthOcclusionToggleVisible(runtime: VrPanelRuntimeState): boolean {
  return runtime.depthSensingSupported;
}

export function depthOcclusionToggleLabel(runtime: VrPanelRuntimeState): string {
  if (!runtime.depthSensingSupported) return 'Depth Occlusion: Unavailable';
  return runtime.depthOcclusionEnabled ? 'Depth Occlusion: ON' : 'Depth Occlusion: OFF';
}

export function roomScanButtonVisible(runtime: VrPanelRuntimeState): boolean {
  return runtime.roomCaptureAvailable && !runtime.roomScanAvailable;
}

export function roomScanStatusLabel(runtime: VrPanelRuntimeState): string {
  if (runtime.roomScanAvailable) {
    return runtime.anchorsSupported
      ? 'Room scan ready · anchors keep placed characters on furniture'
      : 'Room scan ready · placement uses scene mesh grounding';
  }
  if (runtime.roomCaptureAvailable) return 'No room scan yet. Scan the room to place characters on furniture.';
  return 'Scene mesh is unavailable. Characters use the floor until a scan is shared.';
}

export function sandboxMotionModeIds(): CharacterPhysicsMode[] {
  return SANDBOX_MOTION_MODES.map((mode) => mode.id);
}

export function listVrSandboxControlIds(
  selected: SpawnedCharacterInfo | null,
  runtime: VrPanelRuntimeState
): string[] {
  const ids = [
    'spawn-capacity',
    'cycle-prev-character',
    'cycle-next-character',
    'remove-selected-character',
    'character-scale-down',
    'character-scale-slider',
    'character-scale-up',
    'chest-scale-down',
    'chest-scale-slider',
    'chest-scale-up',
    'place-surface-btn',
    ...SANDBOX_MOTION_MODES.map((mode) => `mode-${mode.id}`),
  ];
  if (depthOcclusionToggleVisible(runtime)) {
    ids.push('depth-occlusion-toggle');
  }
  if (!selected) {
    return ids.filter((id) => id === 'spawn-capacity' || id === 'depth-occlusion-toggle');
  }
  return ids;
}

export function selectedCharacterScaleIndependent(
  characters: Array<Pick<SpawnedCharacterInfo, 'instanceId' | 'scale' | 'chestScale' | 'mode'>>,
  instanceId: string,
  nextScale: number
): Array<Pick<SpawnedCharacterInfo, 'instanceId' | 'scale' | 'chestScale' | 'mode'>> {
  return characters.map((character) =>
    character.instanceId === instanceId
      ? { ...character, scale: clampCharacterScale(nextScale) }
      : { ...character }
  );
}
