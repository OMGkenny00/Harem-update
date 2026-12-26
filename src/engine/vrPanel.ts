import * as THREE from 'three';
import {
  CharacterPhysicsMode,
  ImportedModelSummary,
  ModelToggleItem,
  RoomState,
  RoomTheme,
  SpawnedCharacterInfo,
  ToggleCategory,
} from '../types/sanctuary';
import { SANDBOX_MOTION_MODES } from './sandboxFeatures';
import {
  CHARACTER_SCALE_STEP,
  CHEST_SCALE_STEP,
  DEFAULT_VR_PANEL_RUNTIME,
  canSpawnAnotherCharacter,
  characterScaleFromSlider,
  chestScaleFromSlider,
  cycleSelectedInstanceId,
  depthOcclusionToggleLabel,
  depthOcclusionToggleVisible,
  roomScanButtonVisible,
  roomScanStatusLabel,
  sliderFromCharacterScale,
  sliderFromChestScale,
  spawnCapacityLabel,
  type VrPanelRuntimeState,
} from './vrPanelState';
import { MAX_SPAWNED_CHARACTERS } from './sceneInteraction';
import { formatBuildIdentityBadge, markSubsystemInitialized } from './buildIdentity';

export type VrMenuTab = 'spawn' | 'toggles' | 'physics' | 'room';

export interface VrPanelHitRegion {
  id: string;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  action: () => void;
  onDrag?: (u: number) => void;
}

export interface VrPanelCallbacks {
  onSpawnModel: (modelId: string) => void;
  onSelectPackageAsset: (instanceId: string, assetName: string) => void;
  onTriggerImport: () => void;
  onSelectInstance: (instanceId: string) => void;
  onRemoveInstance: (instanceId: string) => void;
  onToggleItem: (instanceId: string, toggleId: string) => void;
  onSetToggleValue: (instanceId: string, toggleId: string, value: number) => void;
  onBatchCategoryToggle: (
    instanceId: string,
    category: ToggleCategory,
    active: boolean
  ) => void;
  onBatchFolderToggle: (
    instanceId: string,
    category: ToggleCategory,
    folderPath: string,
    active: boolean
  ) => void;
  onResetAllToggles: (instanceId: string) => void;
  onSetMode: (instanceId: string, mode: CharacterPhysicsMode) => void;
  onAdjustScale: (instanceId: string, delta: number) => void;
  onSetScale: (instanceId: string, scale: number) => void;
  onSetChestScale: (instanceId: string, scale: number) => void;
  onRotateCharacter: (
    instanceId: string,
    yawDelta: number,
    pitchDelta: number,
    rollDelta: number
  ) => void;
  onToggleThrust: (instanceId: string) => void;
  onAdjustThrustSpeed: (instanceId: string, delta: number) => void;
  onDropAboveFloor: (instanceId: string) => void;
  onPlaceOnSurface: (instanceId: string) => void;
  onToggleGrabBehavior: () => void;
  onToggleGrabReach: () => void;
  onUnpinInstance: (instanceId: string) => void;
  onResetPose: (instanceId: string) => void;
  onToggleLookAtPlayer: (instanceId: string) => void;
  onToggleCelShaded: () => void;
  onToggleDepthOcclusion: () => void;
  onSetRoomTheme: (theme: RoomTheme) => void;
  onScanRoom: () => void;
  onExitVr: () => void;
}

export interface VrLeftHandMenu {
  group: THREE.Group;
  mesh: THREE.Mesh;
  redraw: (
    library: ImportedModelSummary[],
    spawned: SpawnedCharacterInfo[],
    selectedInstanceId: string | null,
    room: RoomState,
    statusText?: string | null,
    runtime?: VrPanelRuntimeState
  ) => void;
  handleUvClick: (uv: THREE.Vector2) => boolean;
  handleUvDrag: (uv: THREE.Vector2) => boolean;
  endDrag: () => void;
  setTab: (tab: VrMenuTab) => void;
  dispose: () => void;
}

const VRCHAT_FOLDERS: {
  id: ToggleCategory;
  label: string;
  accent: string;
  allowAllOn: boolean;
}[] = [
  { id: 'outfits', label: 'Outfits & Clothes', accent: '#f43f5e', allowAllOn: true },
  { id: 'hair', label: 'Hair & Headwear', accent: '#ec4899', allowAllOn: true },
  { id: 'accessories', label: 'Accessories & Props', accent: '#0ea5e9', allowAllOn: true },
  { id: 'nsfw', label: 'NSFW', accent: '#e11d48', allowAllOn: true },
  { id: 'expressions', label: 'Expressions & Face', accent: '#10b981', allowAllOn: false },
  { id: 'body', label: 'Body & ShapeKeys', accent: '#8b5cf6', allowAllOn: false },
];

function describeToggleTargets(item: ModelToggleItem): string {
  const targets = item.vrcTargets ?? [];
  if (targets.length === 0) {
    if (item.exclusiveOffState) {
      return `Fallback choice · ${(item.exclusiveTags ?? []).join(', ') || 'exclusive group'}`;
    }
    return `Target: ${item.targetName || 'unresolved object'}`;
  }

  const meshNames = Array.from(new Set(
    targets.filter((target) => target.type === 'mesh').map((target) => target.targetName)
  ));
  const shapeNames = Array.from(new Set(
    targets.filter((target) => target.type === 'blendshape').map((target) =>
      target.rendererName ? `${target.targetName} · ${target.rendererName}` : target.targetName
    )
  ));
  const descriptions: string[] = [];
  if (meshNames.length > 0) {
    descriptions.push(`Objects: ${meshNames.slice(0, 2).join(', ')}${meshNames.length > 2 ? ` +${meshNames.length - 2}` : ''}`);
  }
  if (shapeNames.length > 0) {
    descriptions.push(`Shapes: ${shapeNames.slice(0, 2).join(', ')}${shapeNames.length > 2 ? ` +${shapeNames.length - 2}` : ''}`);
  }
  if (item.unsupportedActions?.length) {
    const unsupportedTypes = Array.from(new Set(
      item.unsupportedActions.map((entry) => entry.split(':', 1)[0].trim())
    ));
    descriptions.push(`Unsupported: ${unsupportedTypes.join(', ')}`);
  }
  return descriptions.join(' · ') || `Target: ${item.targetName}`;
}

export function createVrLeftHandMenu(
  callbacks: VrPanelCallbacks
): VrLeftHandMenu {
  markSubsystemInitialized('vr-panel');
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 680;
  const ctx = canvas.getContext('2d')!;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.36, 0.24),
    new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      side: THREE.DoubleSide,
    })
  );
  mesh.userData.isVrPanel = true;

  const group = new THREE.Group();
  group.position.set(0.03, 0.145, -0.055);
  group.rotation.set(-0.58, 0.12, 0);
  group.add(mesh);
  group.visible = true;

  let currentTab: VrMenuTab = 'spawn';
  let activeFolder: ToggleCategory | null = null;
  let activeSubfolder: string | null = null;
  let togglesPage = 0;
  let libraryPage = 0;
  let draggingRegionId: string | null = null;
  const hitRegions: VrPanelHitRegion[] = [];

  const drawBtn = (
    id: string,
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    active: boolean,
    accent: string,
    action: () => void,
    fontSize = 20,
    toggleDot?: boolean,
    badgeText?: string,
    subtitle?: string
  ) => {
    ctx.fillStyle = active ? accent : 'rgba(30, 41, 59, 0.92)';
    ctx.strokeStyle = active ? '#ffffff' : 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 2;

    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 12);
    ctx.fill();
    ctx.stroke();

    if (toggleDot !== undefined) {
      ctx.fillStyle = toggleDot ? '#4ade80' : '#475569';
      ctx.beginPath();
      ctx.arc(x + 24, y + h / 2, 8, 0, Math.PI * 2);
      ctx.fill();
    }

    let badgeW = 0;
    if (badgeText) {
      ctx.font = '600 15px "JetBrains Mono", monospace';
      badgeW = Math.max(54, ctx.measureText(badgeText).width + 18);
      const bx = x + w - badgeW - 12;
      const by = subtitle ? y + 8 : y + (h - 28) / 2;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.beginPath();
      ctx.roundRect(bx, by, badgeW, 28, 7);
      ctx.fill();
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeText, bx + badgeW / 2, y + h / 2);
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = toggleDot !== undefined ? 'left' : 'center';
    ctx.textBaseline = 'middle';

    const pad = (toggleDot !== undefined ? 46 : 18) + (badgeW > 0 ? badgeW + 14 : 0);
    let text = label;
    while (ctx.measureText(text).width > w - pad - 12 && text.length > 4) {
      text = text.slice(0, -2) + '…';
    }
    const textX = toggleDot !== undefined ? x + 44 : x + w / 2 - (badgeW > 0 ? badgeW * 0.25 : 0);
    ctx.fillText(text, textX, y + h / 2 - (subtitle ? 10 : 0));

    if (subtitle) {
      ctx.fillStyle = 'rgba(226, 232, 240, 0.82)';
      ctx.font = '500 13px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      let detail = subtitle;
      const detailMaxWidth = w - (toggleDot !== undefined ? 54 : 26) - (badgeW > 0 ? badgeW + 20 : 10);
      while (ctx.measureText(detail).width > detailMaxWidth && detail.length > 8) {
        detail = detail.slice(0, -2) + '…';
      }
      ctx.fillText(detail, textX, y + h / 2 + 17);
    }

    hitRegions.push({
      id,
      uMin: x / 1024,
      uMax: (x + w) / 1024,
      vMin: 1 - (y + h) / 680,
      vMax: 1 - y / 680,
      action,
    });
  };

  const drawSliderCard = (
    id: string,
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    value: number,
    accent: string,
    onToggle: () => void,
    onChangeValue: (val: number) => void
  ) => {
    const active = value > 0.02;
    ctx.fillStyle = active ? 'rgba(30, 41, 59, 0.96)' : 'rgba(20, 27, 42, 0.92)';
    ctx.strokeStyle = active ? accent : 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 12);
    ctx.fill();
    ctx.stroke();

    // Top row: indicator dot + label + % value (tap top row to snap 0% / 100%)
    const topH = 36;
    ctx.fillStyle = active ? '#4ade80' : '#475569';
    ctx.beginPath();
    ctx.arc(x + 22, y + 20, 7, 0, Math.PI * 2);
    ctx.fill();

    const pctText = `${Math.round(value * 100)}%`;
    ctx.font = '700 16px "JetBrains Mono", monospace';
    ctx.fillStyle = active ? '#f8fafc' : '#94a3b8';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(pctText, x + w - 16, y + 20);

    ctx.fillStyle = '#ffffff';
    ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'left';
    let text = label;
    while (ctx.measureText(text).width > w - 110 && text.length > 4) {
      text = text.slice(0, -2) + '…';
    }
    ctx.fillText(text, x + 38, y + 20);

    hitRegions.push({
      id: `${id}-head`,
      uMin: x / 1024,
      uMax: (x + w) / 1024,
      vMin: 1 - (y + topH) / 680,
      vMax: 1 - y / 680,
      action: onToggle,
    });

    // Bottom row: wide horizontal slider bar track + thumb
    const trackX = x + 16;
    const trackW = w - 32;
    const trackY = y + topH + 10;
    const trackH = 14;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
    ctx.beginPath();
    ctx.roundRect(trackX, trackY, trackW, trackH, 7);
    ctx.fill();

    const fillW = Math.max(0, Math.min(trackW, trackW * value));
    if (fillW > 2) {
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.roundRect(trackX, trackY, fillW, trackH, 7);
      ctx.fill();
    }

    const knobX = trackX + fillW;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(knobX, trackY + trackH / 2, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const trackUMin = trackX / 1024;
    const trackUMax = (trackX + trackW) / 1024;
    const applyDrag = (u: number) => {
      const raw = (u - trackUMin) / Math.max(1e-4, trackUMax - trackUMin);
      const clamped = Math.max(0, Math.min(1, raw));
      const snapped = clamped < 0.04 ? 0 : clamped > 0.96 ? 1 : clamped;
      onChangeValue(snapped);
    };

    hitRegions.push({
      id: `${id}-slider`,
      uMin: x / 1024,
      uMax: (x + w) / 1024,
      vMin: 1 - (y + h) / 680,
      vMax: 1 - (y + topH) / 680,
      action: () => {},
      onDrag: applyDrag,
    });
  };

  let lastArgs: {
    library: ImportedModelSummary[];
    spawned: SpawnedCharacterInfo[];
    selectedInstanceId: string | null;
    room: RoomState;
    statusText?: string | null;
    runtime?: VrPanelRuntimeState;
  } | null = null;

  const redrawSelf = () => {
    if (lastArgs) {
      redraw(
        lastArgs.library,
        lastArgs.spawned,
        lastArgs.selectedInstanceId,
        lastArgs.room,
        lastArgs.statusText,
        lastArgs.runtime
      );
    }
  };

  const redraw = (
    library: ImportedModelSummary[],
    spawned: SpawnedCharacterInfo[],
    selectedInstanceId: string | null,
    room: RoomState,
    statusText?: string | null,
    runtime: VrPanelRuntimeState = DEFAULT_VR_PANEL_RUNTIME
  ) => {
    lastArgs = { library, spawned, selectedInstanceId, room, statusText, runtime };
    hitRegions.length = 0;

    const selected =
      spawned.find((s) => s.instanceId === selectedInstanceId) ??
      spawned[0] ??
      null;

    ctx.clearRect(0, 0, 1024, 680);
    ctx.fillStyle = 'rgba(12, 15, 24, 0.95)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(4, 4, 1016, 672, 26);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 26px Outfit, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Left Hand Menu', 28, 42);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(formatBuildIdentityBadge(), 28, 64);

    if (statusText) {
      ctx.fillStyle = 'rgba(14, 165, 233, 0.26)';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(272, 20, 548, 44, 12);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#e0f2fe';
      ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(statusText, 546, 42);
    }

    drawBtn('exit', 842, 18, 154, 48, 'Exit VR', false, '#e11d48', callbacks.onExitVr, 20);

    const tabs: { id: VrMenuTab; label: string }[] = [
      { id: 'spawn', label: 'Models & Spawn' },
      { id: 'toggles', label: 'Expressions Menu' },
      { id: 'physics', label: 'Ragdoll & Physics' },
      { id: 'room', label: 'Room & MR' },
    ];
    tabs.forEach((t, idx) => {
      drawBtn(
        `tab-${t.id}`,
        28 + idx * 244,
        82,
        232,
        52,
        t.label,
        currentTab === t.id,
        '#f43f5e',
        () => {
          currentTab = t.id;
          redrawSelf();
        },
        20
      );
    });

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(spawnCapacityLabel(spawned.length, runtime.maxSpawned || MAX_SPAWNED_CHARACTERS), 28, 154);

    if (spawned.length > 0) {
      spawned.slice(0, 6).forEach((sp, i) => {
        drawBtn(
          `sel-${sp.instanceId}`,
          168 + (i % 3) * 276,
          140 + Math.floor(i / 3) * 42,
          266,
          38,
          `${sp.name} (${sp.mode})`,
          selected?.instanceId === sp.instanceId,
          '#0ea5e9',
          () => {
            activeFolder = null;
            activeSubfolder = null;
            togglesPage = 0;
            callbacks.onSelectInstance(sp.instanceId);
          },
          15
        );
      });
    }

    const contentTop = spawned.length > 3 ? 232 : spawned.length > 0 ? 214 : 168;

    if (currentTab === 'spawn') {



      if (selected) {
        drawBtn(
          'cycle-prev-character',
          28,
          contentTop,
          150,
          52,
          'Prev Char',
          false,
          '#334155',
          () => {
            const nextId = cycleSelectedInstanceId(spawned, selected.instanceId, -1);
            if (nextId) callbacks.onSelectInstance(nextId);
          },
          18
        );
        drawBtn(
          'despawn-btn',
          190,
          contentTop,
          644,
          52,
          `Remove ${selected.name}`,
          false,
          '#be123c',
          () => callbacks.onRemoveInstance(selected.instanceId),
          20
        );
        drawBtn(
          'cycle-next-character',
          846,
          contentTop,
          150,
          52,
          'Next Char',
          false,
          '#334155',
          () => {
            const nextId = cycleSelectedInstanceId(spawned, selected.instanceId, 1);
            if (nextId) callbacks.onSelectInstance(nextId);
          },
          18
        );
      }

      const selectedModel = selected ? library.find((mdl) => mdl.id === selected.modelId) : null;
      const packageAssets = selectedModel?.packageAssets ?? [];
      const canSwitchPackageAsset = Boolean(selected && packageAssets.length > 1);
      if (canSwitchPackageAsset && selected && selectedModel) {
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('Switch body on the selected avatar:', 28, contentTop + 88);
        const packageChoices = [
          { value: '__combined__', label: 'Combine all' },
          ...packageAssets.slice(0, 3).map((assetName) => ({ value: assetName, label: assetName })),
        ];
        const gap = 8;
        const btnW = (968 - gap * (packageChoices.length - 1)) / packageChoices.length;
        packageChoices.forEach((choice, idx) => {
          const active = choice.value === '__combined__'
            ? selectedModel.unityPackageSelection?.mode !== 'single'
            : selectedModel.unityPackageSelection?.mode === 'single' &&
              selectedModel.unityPackageSelection.assetName === choice.value;
          drawBtn(
            `package-asset-${selected.modelId}-${idx}`,
            28 + idx * (btnW + gap),
            contentTop + 108,
            btnW,
            44,
            choice.label,
            active,
            '#8b5cf6',
            () => {
              if (!active) callbacks.onSelectPackageAsset(selected.instanceId, choice.value);
            },
            16
          );
        });
      }

      const libraryLabelOffset = canSwitchPackageAsset ? 176 : 78;
      const libraryRowOffset = canSwitchPackageAsset ? 202 : 104;
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 20px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(
        library.length === 0
          ? 'No VRM or UnityPackage models imported yet.'
          : 'Imported Library (Spawns inside Room Scale in Sleep Ragdoll Mode):',
        28,
        contentTop + libraryLabelOffset
      );

      const perPage = canSwitchPackageAsset ? 3 : 4;
      const totalPages = Math.max(1, Math.ceil(library.length / perPage));
      libraryPage = Math.min(libraryPage, totalPages - 1);
      const slice = library.slice(
        libraryPage * perPage,
        libraryPage * perPage + perPage
      );

      slice.forEach((mdl, idx) => {
        const y = contentTop + libraryRowOffset + idx * 72;
        const mergeInfo = mdl.mergedCount > 1 ? ` · ${mdl.mergedCount} merged` : '';
        const badge = mdl.sourcePackage
          ? `${mdl.format.toUpperCase()}${mergeInfo}`
          : mdl.format.toUpperCase();
        const spawnOpen = canSpawnAnotherCharacter(spawned.length, runtime.maxSpawned || MAX_SPAWNED_CHARACTERS);
        drawBtn(
          `spawn-${mdl.id}`,
          28,
          y,
          968,
          60,
          spawnOpen ? `Spawn: ${mdl.name}  [${badge}]` : `Scene full (${runtime.maxSpawned || MAX_SPAWNED_CHARACTERS}) · ${mdl.name}`,
          false,
          spawnOpen ? '#10b981' : '#475569',
          () => {
            if (spawnOpen) callbacks.onSpawnModel(mdl.id);
          },
          21
        );
      });

      if (totalPages > 1) {
        drawBtn('lib-prev', 28, 608, 180, 48, 'Prev Page', false, '#475569', () => {
          libraryPage = Math.max(0, libraryPage - 1);
          redrawSelf();
        });
        drawBtn('lib-next', 816, 608, 180, 48, 'Next Page', false, '#475569', () => {
          libraryPage = Math.min(totalPages - 1, libraryPage + 1);
          redrawSelf();
        });
      }
    } else if (currentTab === 'toggles') {
      if (!selected) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 24px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Spawn a model first to open its VRChat Expressions Menu', 512, 390);
      } else if (activeFolder === null) {
        // VRChat-style Action / Expressions Folder Hub
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '600 20px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(
          `Expressions Menu · ${selected.name}`,
          28,
          contentTop + 18
        );

        drawBtn(
          'reset-all-toggles',
          736,
          contentTop - 4,
          260,
          44,
          'Reset Avatar Defaults',
          false,
          '#475569',
          () => callbacks.onResetAllToggles(selected.instanceId),
          18
        );

        const nonEmptyFolders = VRCHAT_FOLDERS.map((f) => {
          const catItems = selected.toggles.filter((t) => t.category === f.id);
          const sliderCount = catItems.filter((t) => t.supportsSlider).length;
          const meshCount = catItems.length - sliderCount;
          return {
            ...f,
            count: catItems.length,
            activeCount: catItems.filter((t) => t.active).length,
            badge:
              sliderCount > 0 && meshCount > 0
                ? `${meshCount}T · ${sliderCount}S`
                : sliderCount > 0
                  ? `${sliderCount} Slider${sliderCount > 1 ? 's' : ''}`
                  : `${meshCount} Toggle${meshCount > 1 ? 's' : ''}`,
          };
        }).filter((f) => f.count > 0);

        if (nonEmptyFolders.length === 0) {
          ctx.fillStyle = '#94a3b8';
          ctx.font = '600 22px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('No meshes or blendshapes found on this model', 512, 410);
        } else {
          nonEmptyFolders.slice(0, 8).forEach((folder, idx) => {
            const col = idx % 2;
            const row = Math.floor(idx / 2);
            const x = 28 + col * 490;
            const y = contentTop + 52 + row * 90;
            drawBtn(
              `folder-${folder.id}`,
              x,
              y,
              474,
              76,
              `${folder.label} (${folder.activeCount}/${folder.count})`,
              folder.activeCount > 0,
              folder.accent,
              () => {
                activeFolder = folder.id;
                activeSubfolder = null;
                togglesPage = 0;
                redrawSelf();
              },
              19,
              undefined,
              folder.badge
            );
          });
        }
      } else {
        // Preserve the source menu folder paths under the broader convenience categories.
        const folderMeta =
          VRCHAT_FOLDERS.find((f) => f.id === activeFolder) ?? VRCHAT_FOLDERS[0];
        const categoryItems = selected.toggles.filter((t) => t.category === activeFolder);
        const folderMap = new Map<string, ModelToggleItem[]>();
        for (const item of categoryItems) {
          const key = item.folderHint?.trim() ?? '';
          const list = folderMap.get(key) ?? [];
          list.push(item);
          folderMap.set(key, list);
        }
        const hasNamedFolders = Array.from(folderMap.keys()).some((key) => key.length > 0);
        const showingFolderHub = activeSubfolder === null && hasNamedFolders;
        const items = activeSubfolder === null
          ? categoryItems
          : (folderMap.get(activeSubfolder) ?? []);
        const hasToggleItems = items.some((t) => !t.supportsSlider);

        drawBtn(
          'folder-back',
          28,
          contentTop,
          170,
          48,
          '< Back',
          false,
          '#475569',
          () => {
            if (activeSubfolder !== null) {
              activeSubfolder = null;
            } else {
              activeFolder = null;
            }
            togglesPage = 0;
            redrawSelf();
          },
          19
        );

        ctx.fillStyle = '#f8fafc';
        ctx.font = '700 21px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'left';
        const folderTitle = activeSubfolder === null
          ? folderMeta.label
          : (activeSubfolder || 'General');
        const visibleItems = showingFolderHub ? categoryItems : items;
        ctx.fillText(
          folderTitle + ' (' + visibleItems.length + ')',
          216,
          contentTop + 24
        );

        if (showingFolderHub || activeSubfolder === null) {
          if (folderMeta.allowAllOn && categoryItems.some((t) => !t.supportsSlider)) {
            drawBtn(
              'category-all-on',
              736,
              contentTop,
              124,
              48,
              'All ON',
              false,
              '#059669',
              () => callbacks.onBatchCategoryToggle(selected.instanceId, activeFolder!, true),
              18
            );
            drawBtn(
              'category-all-off',
              872,
              contentTop,
              124,
              48,
              'All OFF',
              false,
              '#be123c',
              () => callbacks.onBatchCategoryToggle(selected.instanceId, activeFolder!, false),
              18
            );
          } else {
            drawBtn(
              'category-all-off',
              760,
              contentTop,
              236,
              48,
              'Reset Category OFF',
              false,
              '#be123c',
              () => callbacks.onBatchCategoryToggle(selected.instanceId, activeFolder!, false),
              18
            );
          }
        } else {
          if (folderMeta.allowAllOn && hasToggleItems) {
            drawBtn(
              'subfolder-all-on',
              736,
              contentTop,
              124,
              48,
              'All ON',
              false,
              '#059669',
              () => callbacks.onBatchFolderToggle(selected.instanceId, activeFolder!, activeSubfolder!, true),
              18
            );
            drawBtn(
              'subfolder-all-off',
              872,
              contentTop,
              124,
              48,
              'All OFF',
              false,
              '#be123c',
              () => callbacks.onBatchFolderToggle(selected.instanceId, activeFolder!, activeSubfolder!, false),
              18
            );
          } else {
            drawBtn(
              'subfolder-all-off',
              760,
              contentTop,
              236,
              48,
              'Reset Folder OFF',
              false,
              '#be123c',
              () => callbacks.onBatchFolderToggle(selected.instanceId, activeFolder!, activeSubfolder!, false),
              18
            );
          }
        }

        if (showingFolderHub) {
          const folderEntries = Array.from(folderMap.entries()).sort((a, b) => {
            if (!a[0]) return 1;
            if (!b[0]) return -1;
            return a[0].localeCompare(b[0]);
          });
          const perPage = 6;
          const totalPages = Math.max(1, Math.ceil(folderEntries.length / perPage));
          togglesPage = Math.min(togglesPage, totalPages - 1);
          const pageEntries = folderEntries.slice(
            togglesPage * perPage,
            togglesPage * perPage + perPage
          );
          pageEntries.forEach(([folderPath, folderItems], idx) => {
            const col = idx % 2;
            const row = Math.floor(idx / 2);
            const x = 28 + col * 490;
            const y = contentTop + 58 + row * 86;
            const sliderCount = folderItems.filter((t) => t.supportsSlider).length;
            const toggleCount = folderItems.length - sliderCount;
            const activeCount = folderItems.filter((t) => t.active).length;
            const badge = sliderCount > 0 && toggleCount > 0
              ? toggleCount + 'T · ' + sliderCount + 'S'
              : sliderCount > 0
                ? sliderCount + ' Slider' + (sliderCount > 1 ? 's' : '')
                : toggleCount + ' Toggle' + (toggleCount > 1 ? 's' : '');
            const label = folderPath || 'General';
            drawBtn(
              'subfolder-' + (folderPath || 'general'),
              x,
              y,
              474,
              76,
              label + ' (' + activeCount + '/' + folderItems.length + ')',
              activeCount > 0,
              folderMeta.accent,
              () => {
                activeSubfolder = folderPath;
                togglesPage = 0;
                redrawSelf();
              },
              18,
              undefined,
              badge
            );
          });
          if (totalPages > 1) {
            drawBtn('sub-prev', 28, 608, 190, 48, 'Prev Page', false, '#475569', () => {
              togglesPage = Math.max(0, togglesPage - 1);
              redrawSelf();
            });
            ctx.fillStyle = '#94a3b8';
            ctx.font = '600 20px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText('Page ' + (togglesPage + 1) + ' / ' + totalPages, 512, 632);
            drawBtn('sub-next', 806, 608, 190, 48, 'Next Page', false, '#475569', () => {
              togglesPage = Math.min(totalPages - 1, togglesPage + 1);
              redrawSelf();
            });
          }
        } else {
          const perPage = 6;
          const totalPages = Math.max(1, Math.ceil(items.length / perPage));
          togglesPage = Math.min(togglesPage, totalPages - 1);
          const pageItems = items.slice(
            togglesPage * perPage,
            togglesPage * perPage + perPage
          );

          pageItems.forEach((item, idx) => {
            const col = idx % 2;
            const row = Math.floor(idx / 2);
            const x = 28 + col * 490;
            const y = contentTop + 62 + row * 86;

            if (item.supportsSlider) {
              drawSliderCard(
                'tog-' + item.id,
                x,
                y,
                474,
                76,
                item.label,
                item.value,
                folderMeta.accent,
                () => callbacks.onToggleItem(selected.instanceId, item.id),
                (val) => callbacks.onSetToggleValue(selected.instanceId, item.id, val)
              );
            } else {
              drawBtn(
                'tog-' + item.id,
                x,
                y,
                474,
                76,
                item.label,
                item.active,
                folderMeta.accent,
                () => callbacks.onToggleItem(selected.instanceId, item.id),
                18,
                item.active,
                item.kind === 'vrc'
                  ? `${item.source === 'vrcfury' ? 'FURY' : item.source === 'modular-avatar' ? 'MA' : 'VRC'}${item.unsupportedActions?.length ? ' · PARTIAL' : ''}`
                  : 'Mesh',
                describeToggleTargets(item)
              );
            }
          });

          if (totalPages > 1) {
            drawBtn('tg-prev', 28, 608, 190, 48, 'Prev Page', false, '#475569', () => {
              togglesPage = Math.max(0, togglesPage - 1);
              redrawSelf();
            });
            ctx.fillStyle = '#94a3b8';
            ctx.font = '600 20px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(
              'Page ' + (togglesPage + 1) + ' / ' + totalPages,
              512,
              632
            );
            drawBtn('tg-next', 806, 608, 190, 48, 'Next Page', false, '#475569', () => {
              togglesPage = Math.min(totalPages - 1, togglesPage + 1);
              redrawSelf();
            });
          }
        }
      }
    } else if (currentTab === 'physics') {
      if (!selected) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 24px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Spawn a model to control Ragdoll & Physics', 512, 330);
      } else {
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('Motion Mode', 28, contentTop + 8);

        SANDBOX_MOTION_MODES.forEach((m, i) => {
          drawBtn(
            `mode-${m.id}`,
            28 + i * 245,
            contentTop + 18,
            233,
            46,
            m.label,
            selected.mode === m.id,
            '#f43f5e',
            () => callbacks.onSetMode(selected.instanceId, m.id),
            16
          );
        });

        const row1Modes: { id: CharacterPhysicsMode; label: string }[] = [
          { id: 'stand', label: 'Stand Up' },
          { id: 'sit', label: 'Sit Pose' },
          { id: 'kneel', label: 'Kneel' },
          { id: 'all_fours', label: 'All Fours' },
        ];
        row1Modes.forEach((m, i) => {
          drawBtn(
            `mode-${m.id}`,
            28 + i * 245,
            contentTop + 70,
            233,
            36,
            m.label,
            selected.mode === m.id,
            '#fb7185',
            () => callbacks.onSetMode(selected.instanceId, m.id),
            15
          );
        });

        const row2Modes: { id: CharacterPhysicsMode; label: string }[] = [
          { id: 'recline', label: 'Recline' },
          { id: 'lie_back', label: 'Lie Back' },
        ];
        row2Modes.forEach((m, i) => {
          drawBtn(
            `mode-${m.id}`,
            28 + i * 328,
            contentTop + 110,
            312,
            34,
            m.label,
            selected.mode === m.id,
            '#fb7185',
            () => callbacks.onSetMode(selected.instanceId, m.id),
            15
          );
        });

        const rotBtns: {
          id: string;
          label: string;
          yaw: number;
          pitch: number;
          roll: number;
        }[] = [
          { id: 'rot-yaw-l', label: 'Turn ⟲', yaw: 0.5236, pitch: 0, roll: 0 },
          { id: 'rot-yaw-r', label: 'Turn ⟳', yaw: -0.5236, pitch: 0, roll: 0 },
          { id: 'rot-pitch-f', label: 'Tilt ↥', yaw: 0, pitch: 0.2618, roll: 0 },
          { id: 'rot-pitch-b', label: 'Tilt ↧', yaw: 0, pitch: -0.2618, roll: 0 },
          { id: 'rot-roll-l', label: 'Roll ⟲', yaw: 0, pitch: 0, roll: 0.2618 },
          { id: 'rot-roll-r', label: 'Roll ⟳', yaw: 0, pitch: 0, roll: -0.2618 },
        ];
        rotBtns.forEach((rb, i) => {
          drawBtn(
            rb.id,
            28 + i * 163,
            contentTop + 150,
            153,
            40,
            rb.label,
            false,
            '#334155',
            () => callbacks.onRotateCharacter(selected.instanceId, rb.yaw, rb.pitch, rb.roll),
            16
          );
        });

        const inSleepMode = selected.mode === 'sleep' || selected.mode === 'awake';
        const scaleRowY = Math.min(contentTop + 196, 430);
        drawBtn(
          'character-scale-down',
          28,
          scaleRowY,
          70,
          52,
          '−',
          false,
          '#334155',
          () => callbacks.onAdjustScale(selected.instanceId, -CHARACTER_SCALE_STEP),
          24
        );
        drawSliderCard(
          'character-scale-slider',
          104,
          scaleRowY,
          360,
          52,
          `Scale ${selected.scale.toFixed(2)}x`,
          Math.max(0.03, sliderFromCharacterScale(selected.scale)),
          '#38bdf8',
          () => callbacks.onSetScale(selected.instanceId, 1),
          (val) => callbacks.onSetScale(selected.instanceId, characterScaleFromSlider(val))
        );
        drawBtn(
          'character-scale-up',
          470,
          scaleRowY,
          70,
          52,
          '+',
          false,
          '#334155',
          () => callbacks.onAdjustScale(selected.instanceId, CHARACTER_SCALE_STEP),
          24
        );
        drawBtn(
          'chest-scale-down',
          548,
          scaleRowY,
          70,
          52,
          '−',
          false,
          '#334155',
          () => callbacks.onSetChestScale(selected.instanceId, selected.chestScale - CHEST_SCALE_STEP),
          24
        );
        drawSliderCard(
          'chest-scale-slider',
          624,
          scaleRowY,
          296,
          52,
          `Chest ${selected.chestScale.toFixed(2)}x`,
          Math.max(0.03, sliderFromChestScale(selected.chestScale)),
          '#a78bfa',
          () => callbacks.onSetChestScale(selected.instanceId, 1),
          (val) => callbacks.onSetChestScale(selected.instanceId, chestScaleFromSlider(val))
        );
        drawBtn(
          'chest-scale-up',
          926,
          scaleRowY,
          70,
          52,
          '+',
          false,
          '#334155',
          () => callbacks.onSetChestScale(selected.instanceId, selected.chestScale + CHEST_SCALE_STEP),
          24
        );

        const actionRowY = scaleRowY + 58;
        drawBtn(
          'drop-btn',
          28,
          actionRowY,
          150,
          44,
          selected.pinnedCount > 0
            ? `Unpin (${selected.pinnedCount})`
            : 'Drop',
          selected.pinnedCount > 0,
          '#0ea5e9',
          () => {
            if (selected.pinnedCount > 0) {
              callbacks.onUnpinInstance(selected.instanceId);
            } else {
              callbacks.onDropAboveFloor(selected.instanceId);
            }
          },
          16
        );
        drawBtn(
          'place-surface-btn',
          186,
          actionRowY,
          196,
          44,
          'Place On Surface',
          false,
          '#14b8a6',
          () => callbacks.onPlaceOnSurface(selected.instanceId),
          16
        );
        drawBtn(
          'reset-pose-btn',
          390,
          actionRowY,
          150,
          44,
          inSleepMode ? 'Reset Upright' : 'Reset Pose',
          false,
          '#6366f1',
          () => callbacks.onResetPose(selected.instanceId),
          16
        );
        drawBtn(
          'look-at-player-btn',
          548,
          actionRowY,
          150,
          44,
          selected.mode === 'sleep'
            ? 'Look: Off'
            : selected.lookAtPlayer
              ? 'Look: ON'
              : 'Look: OFF',
          selected.mode !== 'sleep' && selected.lookAtPlayer,
          selected.mode === 'sleep' ? '#334155' : '#10b981',
          () => callbacks.onToggleLookAtPlayer(selected.instanceId),
          16
        );
        drawBtn(
          'remove-selected-character',
          706,
          actionRowY,
          140,
          44,
          'Remove',
          false,
          '#be123c',
          () => callbacks.onRemoveInstance(selected.instanceId),
          16
        );
        drawBtn(
          'thrust-toggle',
          854,
          actionRowY,
          142,
          44,
          inSleepMode ? 'Pulse: Off' : selected.thrustEnabled ? 'Pulse: ON' : 'Pulse: OFF',
          !inSleepMode && selected.thrustEnabled,
          inSleepMode ? '#334155' : '#f43f5e',
          () => callbacks.onToggleThrust(selected.instanceId),
          15
        );
      }

      drawBtn(
        'grab-behavior-toggle',
        28,
        536,
        968,
        42,
        room.grabBehavior === 'pin'
          ? 'Grab Mode: Stay Where Left (Pin)'
          : 'Grab Mode: Body Has Physics',
        room.grabBehavior === 'pin',
        '#8b5cf6',
        callbacks.onToggleGrabBehavior,
        18
      );
      drawBtn(
        'grab-reach-toggle',
        28,
        586,
        968,
        40,
        room.grabReach === 'close'
          ? 'Grab Reach: Close Touch Only'
          : 'Grab Reach: Far (Ray) + Close',
        room.grabReach === 'close',
        '#0ea5e9',
        callbacks.onToggleGrabReach,
        18
      );
    } else if (currentTab === 'room') {
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 20px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(
        'Environment (Quest Room-Scale & MR Surface Colliders)',
        28,
        contentTop + 20
      );

      const rooms: { id: RoomTheme; label: string }[] = [
        { id: 'loft', label: 'Cozy Loft' },
        { id: 'tatami', label: 'Tatami Suite' },
        { id: 'terrace', label: 'Rooftop Terrace' },
        { id: 'passthrough', label: 'MR Passthrough' },
      ];
      rooms.forEach((r, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        drawBtn(
          `rm-${r.id}`,
          28 + col * 490,
          contentTop + 48 + row * 86,
          474,
          72,
          r.label,
          room.theme === r.id,
          '#0ea5e9',
          () => callbacks.onSetRoomTheme(r.id),
          22
        );
      });

      drawBtn(
        'cel-shade-room-btn',
        28,
        contentTop + 228,
        964,
        56,
        room.celShaded ? 'Texture: Cel-Shaded (Anime)' : 'Texture: Original Shading',
        room.celShaded,
        '#ec4899',
        callbacks.onToggleCelShaded,
        20
      );

      if (depthOcclusionToggleVisible(runtime)) {
        drawBtn(
          'depth-occlusion-toggle',
          28,
          contentTop + 292,
          964,
          56,
          depthOcclusionToggleLabel(runtime),
          runtime.depthOcclusionEnabled,
          '#14b8a6',
          callbacks.onToggleDepthOcclusion,
          20
        );
      } else {
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('Depth occlusion is available in Quest mixed reality when depth sensing is active.', 28, contentTop + 318);
      }

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(roomScanStatusLabel(runtime), 28, contentTop + 372);

      if (roomScanButtonVisible(runtime)) {
        drawBtn(
          'scan-room-btn',
          28,
          contentTop + 392,
          964,
          56,
          'Scan Room',
          false,
          '#38bdf8',
          callbacks.onScanRoom,
          20
        );
      }
    }

    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 17px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(
      currentTab === 'physics'
        ? 'Grip grabs body or floor circle · Trigger clicks menu · Right stick moves & turns'
        : 'Press Left Menu / X / Y button to dismiss or reopen',
      996,
      648
    );

    texture.needsUpdate = true;
  };

  const handleUvClick = (uv: THREE.Vector2): boolean => {
    for (const region of hitRegions) {
      if (
        uv.x >= region.uMin &&
        uv.x <= region.uMax &&
        uv.y >= region.vMin &&
        uv.y <= region.vMax
      ) {
        if (region.onDrag) {
          draggingRegionId = region.id;
          region.onDrag(uv.x);
          return true;
        }
        draggingRegionId = null;
        region.action();
        return true;
      }
    }
    return false;
  };

  const handleUvDrag = (uv: THREE.Vector2): boolean => {
    if (!draggingRegionId) return false;
    const region = hitRegions.find((r) => r.id === draggingRegionId);
    if (region?.onDrag) {
      region.onDrag(uv.x);
      return true;
    }
    return false;
  };

  const endDrag = () => {
    draggingRegionId = null;
  };

  const setTab = (tab: VrMenuTab) => {
    currentTab = tab;
    redrawSelf();
  };

  const dispose = () => {
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
    texture.dispose();
  };

  return {
    group,
    mesh,
    redraw,
    handleUvClick,
    handleUvDrag,
    endDrag,
    setTab,
    dispose,
  };
}
