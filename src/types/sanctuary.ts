export type RoomTheme = 'loft' | 'tatami' | 'terrace' | 'passthrough';

export type LightingPreset = 'sunset' | 'night' | 'morning' | 'lofi';

export type CharacterPhysicsMode =
  | 'sleep'
  | 'awake'
  | 'motion_gravity'
  | 'motion_float'
  | 'stand'
  | 'sit'
  | 'kneel'
  | 'all_fours'
  | 'recline'
  | 'lie_back';

export type ImportedModelFormat = 'vrm' | 'glb' | 'fbx';

export type UnityPackageModelRole = 'body-candidate' | 'attachment' | 'clothing-attachment' | 'optional';

export interface ExtraSubModel {
  name: string;
  format: ImportedModelFormat;
  data: ArrayBuffer;
  /** Whether this asset competes for the primary body, is an add-on, or is available only for explicit single-asset inspection. */
  role?: UnityPackageModelRole;
}

export interface UnityMaterialBinding {
  name: string;
  mainTexKey?: string;
  emissionTexKey?: string;
  color?: [number, number, number, number];
  isCutout?: boolean;
  isTransparent?: boolean;
  doubleSide?: boolean;
}

export interface VrcActionTarget {
  type: 'mesh' | 'blendshape';
  targetName: string;
  onValue: number;
  offValue: number;
  /** Optional GameObject/renderer scope for renderer-specific blendshape actions. */
  rendererName?: string;
}

export interface VrcExtractedControl {
  id: string;
  label: string;
  folderHint?: string;
  category: ToggleCategory;
  supportsSlider: boolean;
  defaultValue: number;
  targets: VrcActionTarget[];
  source?: 'vrchat-menu' | 'modular-avatar' | 'vrcfury';
  exclusiveTags?: string[];
  exclusiveOffState?: boolean;
  /** Actions retained in the menu but not implemented by the browser runtime. */
  unsupportedActions?: string[];
}

export interface UnityJointConstraintSpec {
  targetBone: string;
  connectedBone?: string;
  kind: 'character' | 'configurable' | 'hinge';
  twistMinDeg?: number;
  twistMaxDeg?: number;
  swing1Deg?: number;
  swing2Deg?: number;
  hingeMinDeg?: number;
  hingeMaxDeg?: number;
  angularXFree?: boolean;
  angularYFree?: boolean;
  angularZFree?: boolean;
}

export interface UnityPhysBoneConstraintSpec {
  rootBone: string;
  limitType?: number;
  maxAngleXDeg?: number;
  maxAngleZDeg?: number;
  limitRotationDeg?: [number, number, number];
  pull?: number;
  spring?: number;
  stiffness?: number;
  gravity?: number;
  immobile?: number;
  radius?: number;
  ignoreBones?: string[];
}

export interface UnityTransformConstraintSource {
  sourceBone: string;
  weight: number;
}

export interface UnityTransformConstraintSpec {
  targetBone: string;
  kind: 'rotation' | 'position' | 'parent' | 'aim' | 'lookAt' | 'scale';
  weight: number;
  sources: UnityTransformConstraintSource[];
  affectRotation?: [boolean, boolean, boolean];
  affectTranslation?: [boolean, boolean, boolean];
  aimVector?: [number, number, number];
  upVector?: [number, number, number];
}

export interface UnityPackageConstraints {
  joints?: UnityJointConstraintSpec[];
  physBones?: UnityPhysBoneConstraintSpec[];
  transforms?: UnityTransformConstraintSpec[];
}

export interface UnityPackageSelection {
  mode: 'combined' | 'single';
  /** Exact extracted UnityPackage model asset name when mode is 'single'. */
  assetName?: string;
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
  selectedModelAssets: Array<{
    name: string;
    format: ImportedModelFormat;
    byteLength: number;
    role: 'primary' | 'secondary';
  }>;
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

export interface ImportedModelRecord {
  id: string;
  name: string;
  format: ImportedModelFormat;
  sourcePackage?: string;
  /** Name of the primary asset extracted from a multi-asset UnityPackage. */
  primaryAssetName?: string;
  /** Import-time classification used to choose the body without attaching alternate base models. */
  primaryAssetRole?: UnityPackageModelRole;
  /** Persisted composition choice for UnityPackages containing multiple model assets. */
  unityPackageSelection?: UnityPackageSelection;
  /** Serializable import audit for the source UnityPackage; never contains binary assets. */
  unityPackageImportReport?: UnityPackageImportReport;
  data: ArrayBuffer;
  extraModels?: ExtraSubModel[];
  auxFiles: Record<string, ArrayBuffer>;
  materialBindings?: Record<string, UnityMaterialBinding>;
  vrcControls?: VrcExtractedControl[];
  prefabHiddenMeshes?: string[];
  prefabActiveMeshes?: string[];
  physBoneNames?: string[];
  unityConstraints?: UnityPackageConstraints;
  addedAt: number;
}

export interface ImportedModelSummary {
  id: string;
  name: string;
  format: ImportedModelFormat;
  sourcePackage?: string;
  mergedCount: number;
  /** Available independent model assets inside a UnityPackage. */
  packageAssets?: string[];
  /** Persisted choice shown in the avatar library selector. */
  unityPackageSelection?: UnityPackageSelection;
  /** Import audit summary for UnityPackage-backed library entries. */
  unityPackageImportReport?: UnityPackageImportReport;
  addedAt: number;
}

export type ModelToggleKind = 'mesh' | 'blendshape' | 'expression' | 'vrc';

export type ToggleCategory =
  | 'outfits'
  | 'hair'
  | 'accessories'
  | 'nsfw'
  | 'expressions'
  | 'body'
  | 'visemes';

export type GrabBehavior = 'physics' | 'pin';

export type GrabReach = 'far' | 'close';

export interface ModelToggleItem {
  id: string;
  kind: ModelToggleKind;
  category: ToggleCategory;
  label: string;
  targetName: string;
  active: boolean;
  value: number;
  supportsSlider: boolean;
  vrcTargets?: VrcActionTarget[];
  /** Originating avatar control system, preserved for diagnostics and UI labelling. */
  source?: 'vrchat-menu' | 'modular-avatar' | 'vrcfury';
  /** Imported VRChat/VRCFury/Modular Avatar menu folder path, when available. */
  folderHint?: string;
  /** Authored default value, used when resetting an avatar's imported controls. */
  defaultValue?: number;
  /** VRCFury exclusive-tag group membership. */
  exclusiveTags?: string[];
  /** Special choice that turns the other members of an exclusive group off. */
  exclusiveOffState?: boolean;
  /** Non-fatal import limitations for a partially implemented source control. */
  unsupportedActions?: string[];
}

export interface SpawnedCharacterInfo {
  instanceId: string;
  modelId: string;
  name: string;
  mode: CharacterPhysicsMode;
  scale: number;
  chestScale: number;
  pinnedCount: number;
  lookAtPlayer: boolean;
  thrustEnabled: boolean;
  thrustSpeed: number;
  toggles: ModelToggleItem[];
}

export interface RoomState {
  theme: RoomTheme;
  lighting: LightingPreset;
  grabBehavior: GrabBehavior;
  grabReach: GrabReach;
  celShaded: boolean;
  depthOcclusion?: boolean;
}

export interface XrSupportStatus {
  vrSupported: boolean;
  arSupported: boolean;
  checked: boolean;
  activeMode: 'none' | 'vr' | 'ar' | 'desktop_sim';
}

export const INITIAL_ROOM_STATE: RoomState = {
  theme: 'loft',
  lighting: 'sunset',
  grabBehavior: 'physics',
  grabReach: 'far',
  celShaded: false,
  depthOcclusion: true,
};
