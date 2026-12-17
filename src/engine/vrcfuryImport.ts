import type {
  ModelToggleItem,
  ToggleCategory,
  VrcActionTarget,
  VrcExtractedControl,
} from '../types/sanctuary';

const VRC_FURY_SCRIPT_GUID = 'd9e94e501a2d4c95bff3d5601013d923';

export interface VrcFuryMenuRoot {
  guid: string;
  prefix: string;
}

export interface VrcFuryParserOptions {
  assetGuid?: string;
  resolveObjectRef: (fileId: string, guid?: string) => string | undefined;
  resolveAnimationTargets: (guid: string) => VrcActionTarget[];
  isInitiallyActive: (targetName: string) => boolean;
  classifyCategory: (rawName: string, folderHint: string, supportsSlider: boolean) => ToggleCategory;
  shouldIncludeComponent?: (componentText: string) => boolean;
  isUnsupportedMenuPath?: (value: string) => boolean;
}

export interface VrcFuryParseResult {
  controls: VrcExtractedControl[];
  menuRoots: VrcFuryMenuRoot[];
  componentsScanned: number;
  unsupportedControls: number;
  ignoredControls: number;
}

interface ManagedReferenceEntry {
  rid: string;
  className: string;
  namespace: string;
  data: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function unquoteYamlScalar(value: string): string {
  const trimmed = value.trim().replace(/\\s+#.*$/, '');
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\\"/g, '"').replace(/\\\\/g, '\\');
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function readScalar(source: string, key: string): string | undefined {
  const keyPattern = new RegExp('^\\\\s*(?:-\\\\s*)?' + escapeRegExp(key) + '\\\\s*:');
  const line = source.split(/\\r?\\n/).find((candidate) => keyPattern.test(candidate));
  if (!line) return undefined;
  const colon = line.indexOf(':');
  return unquoteYamlScalar(line.slice(colon + 1));
}

function readNumber(source: string, key: string, fallback = 0): number {
  const raw = readScalar(source, key);
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readBoolean(source: string, key: string, fallback = false): boolean {
  const raw = readScalar(source, key);
  if (raw === undefined || raw === '') return fallback;
  return /^(?:1|true|yes)$/i.test(raw);
}

function extractYamlSection(source: string, key: string): string {
  const lines = source.split(/\\r?\\n/);
  const keyPattern = new RegExp('^\\\\s*(?:-\\\\s*)?' + escapeRegExp(key) + '\\\\s*:');
  const keyIndex = lines.findIndex((line) => keyPattern.test(line));
  if (keyIndex < 0) return '';

  const parentIndent = lines[keyIndex].match(/^\\s*/)?.[0].length ?? 0;
  const output: string[] = [];
  for (let i = keyIndex + 1; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      output.push(line);
      continue;
    }
    const indent = line.match(/^\\s*/)?.[0].length ?? 0;
    if (
      indent <= parentIndent &&
      !trimmed.startsWith('-') &&
      /^[A-Za-z_][A-Za-z0-9_]*\\s*:/.test(trimmed)
    ) {
      break;
    }
    output.push(line);
  }
  return output.join('\\n');
}

function readReferenceIds(source: string): string[] {
  return Array.from(source.matchAll(/\\brid:\\s*(-?\\d+)/g), (match) => match[1]);
}

function parseManagedReferences(componentText: string): Map<string, ManagedReferenceEntry> {
  const output = new Map<string, ManagedReferenceEntry>();
  const markerIndex = componentText.indexOf('RefIds:');
  if (markerIndex < 0) return output;

  const refsText = componentText.slice(markerIndex + 'RefIds:'.length);
  const candidates = Array.from(
    refsText.matchAll(/^([ \\t]*)-[ \\t]*rid:[ \\t]*(-?\\d+)[ \\t]*$/gm)
  );
  if (candidates.length === 0) return output;

  const listIndent = Math.min(...candidates.map((match) => match[1].length));
  const topLevel = candidates.filter((match) => match[1].length === listIndent);

  for (let i = 0; i < topLevel.length; i++) {
    const current = topLevel[i];
    const start = current.index ?? 0;
    const end = i + 1 < topLevel.length
      ? (topLevel[i + 1].index ?? refsText.length)
      : refsText.length;
    const entryText = refsText.slice(start, end);
    const classMatch = entryText.match(/\\bclass:\\s*([^,}\\r\\n]+)/);
    const namespaceMatch = entryText.match(/\\bns:\\s*([^,}\\r\\n]+)/);
    const data = extractYamlSection(entryText, 'data');
    if (!classMatch || !data) continue;
    output.set(current[2], {
      rid: current[2],
      className: unquoteYamlScalar(classMatch[1]),
      namespace: namespaceMatch ? unquoteYamlScalar(namespaceMatch[1]) : '',
      data,
    });
  }
  return output;
}

function readObjectReference(
  source: string,
  key: string
): { fileId: string; guid?: string } | null {
  const keyPattern = new RegExp(
    '(?:^|\\\\n)\\\\s*(?:-\\\\s*)?' + escapeRegExp(key) +
      '\\\\s*:\\\\s*\\\\{[^}]*fileID:\\\\s*(-?\\\\d+)(?:,\\\\s*guid:\\\\s*([a-fA-F0-9]{32}))?[^}]*\\\\}',
    'm'
  );
  const inlineMatch = source.match(keyPattern);
  if (inlineMatch && inlineMatch[1] !== '0') {
    return { fileId: inlineMatch[1], guid: inlineMatch[2]?.toLowerCase() };
  }

  const section = extractYamlSection(source, key);
  if (!section) return null;
  const fileIdMatch = section.match(/\\bfileID:\\s*(-?\\d+)/);
  if (!fileIdMatch || fileIdMatch[1] === '0') return null;
  const guidMatch = section.match(/\\bguid:\\s*([a-fA-F0-9]{32})/);
  return {
    fileId: fileIdMatch[1],
    guid: guidMatch?.[1]?.toLowerCase(),
  };
}

function parseMenuPath(path: string): { label: string; folderHint?: string } {
  const placeholder = '\\u0000';
  const parts = path
    .replace(/\\\\\\//g, placeholder)
    .split('/')
    .map((part) => part.replaceAll(placeholder, '/').trim())
    .filter(Boolean);
  const label = parts.pop() ?? path.trim();
  return {
    label,
    folderHint: parts.length > 0 ? parts.join(' / ') : undefined,
  };
}

function parseComponentFeatureRefs(componentText: string): string[] {
  const contentMatch = componentText.match(
    /\\bcontent:(?:[ \\t]*\\{\\s*rid:\\s*(-?\\d+)|\\r?\\n[ \\t]+rid:\\s*(-?\\d+))/
  );
  if (contentMatch) return [contentMatch[1] ?? contentMatch[2]];

  const configSection = extractYamlSection(componentText, 'config');
  const featureSection = extractYamlSection(configSection, 'features');
  return readReferenceIds(featureSection);
}

function normalizeMenuPrefix(value: string): string {
  return value.split('/').map((part) => part.trim()).filter(Boolean).join(' / ');
}

function parseFullControllerMenus(data: string): VrcFuryMenuRoot[] {
  const menusSection = extractYamlSection(data, 'menus');
  if (!menusSection) return [];
  const starts = Array.from(menusSection.matchAll(/^([ \\t]*)-\\s*menu\\s*:/gm));
  if (starts.length === 0) return [];

  const roots: VrcFuryMenuRoot[] = [];
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i].index ?? 0;
    const end = i + 1 < starts.length ? (starts[i + 1].index ?? menusSection.length) : menusSection.length;
    const entry = menusSection.slice(start, end);
    const menuRef = readObjectReference(entry, 'menu');
    if (!menuRef?.guid) continue;
    const prefix = normalizeMenuPrefix(readScalar(entry, 'prefix') ?? '');
    roots.push({ guid: menuRef.guid, prefix });
  }
  return roots;
}

function parseAnimationGuid(actionData: string): string | undefined {
  const direct = readObjectReference(actionData, 'clip');
  if (direct?.guid) return direct.guid;

  const clipSection = extractYamlSection(actionData, 'clip');
  const wrapped = readObjectReference(clipSection, 'objRef');
  if (wrapped?.guid) return wrapped.guid;

  const wrappedId = readScalar(clipSection, 'id');
  const fromId = wrappedId?.match(/[a-fA-F0-9]{32}/)?.[0]?.toLowerCase();
  if (fromId) return fromId;

  const guid = clipSection.match(/\\bguid:\\s*([a-fA-F0-9]{32})/);
  return guid?.[1]?.toLowerCase();
}

function normalizeWeight(value: number): number {
  return value > 1.5
    ? Math.max(0, Math.min(1, value / 100))
    : Math.max(0, Math.min(1, value));
}

export function parseVrcFuryToggleComponents(
  unityYaml: string,
  options: VrcFuryParserOptions
): VrcFuryParseResult {
  const controls: VrcExtractedControl[] = [];
  const menuRoots: VrcFuryMenuRoot[] = [];
  let componentsScanned = 0;
  let unsupportedControls = 0;
  let ignoredControls = 0;

  const componentBlocks = unityYaml.split(/^--- !u!114 &/m);
  for (let i = 1; i < componentBlocks.length; i++) {
    const componentText = componentBlocks[i];
    if (/m_Enabled:\\s*0\\b/.test(componentText)) continue;
    if (options.shouldIncludeComponent && !options.shouldIncludeComponent(componentText)) continue;

    const scriptGuid = componentText
      .match(/m_Script:\\s*\\{[^}]*guid:\\s*([0-9a-fA-F]{32})/i)?.[1]
      ?.toLowerCase();
    if (scriptGuid !== VRC_FURY_SCRIPT_GUID) continue;

    const componentId = componentText.match(/^\\s*(\\d+)/)?.[1] ?? String(i);
    const references = parseManagedReferences(componentText);
    if (references.size === 0) continue;

    const rootRids = parseComponentFeatureRefs(componentText);
    const candidates = rootRids.length > 0
      ? rootRids.map((rid) => references.get(rid)).filter((entry): entry is ManagedReferenceEntry => Boolean(entry))
      : Array.from(references.values()).filter((entry) => entry.namespace === 'VF.Model.Feature');

    for (const feature of candidates) {
      if (feature.namespace !== 'VF.Model.Feature') continue;

      if (feature.className === 'FullController') {
        for (const root of parseFullControllerMenus(feature.data)) {
          if (!options.isUnsupportedMenuPath?.(root.prefix)) menuRoots.push(root);
          else ignoredControls++;
        }
        continue;
      }

      if (feature.className !== 'Toggle') continue;
      const menuPath = (readScalar(feature.data, 'name') ?? '').trim();
      if (!menuPath) {
        ignoredControls++;
        continue;
      }

      const pathParts = parseMenuPath(menuPath);
      if (
        options.isUnsupportedMenuPath?.(menuPath) ||
        readBoolean(feature.data, 'securityEnabled') ||
        readBoolean(feature.data, 'holdButton')
      ) {
        ignoredControls++;
        continue;
      }

      const supportsSlider = readBoolean(feature.data, 'slider');
      const separateLocal = readBoolean(feature.data, 'separateLocal');
      const localState = separateLocal ? extractYamlSection(feature.data, 'localState') : '';
      const stateSection = /^\\s*actions\\s*:/m.test(localState)
        ? localState
        : extractYamlSection(feature.data, 'state');
      const actionRefs = readReferenceIds(extractYamlSection(stateSection, 'actions'));

      const targetMap = new Map<string, VrcActionTarget>();
      let unsupportedActionCount = 0;

      for (const actionRid of actionRefs) {
        const action = references.get(actionRid);
        if (!action || action.namespace !== 'VF.Model.StateAction') {
          unsupportedActionCount++;
          continue;
        }

        const androidActive = readBoolean(action.data, 'androidActive');
        const desktopActive = readBoolean(action.data, 'desktopActive');
        if ((androidActive || desktopActive) && !androidActive) continue;
        if (readBoolean(action.data, 'remoteOnly')) continue;

        if (action.className === 'ObjectToggleAction') {
          const objectRef = readObjectReference(action.data, 'obj');
          if (!objectRef) {
            unsupportedActionCount++;
            continue;
          }
          const targetName = options.resolveObjectRef(objectRef.fileId, objectRef.guid);
          if (!targetName) {
            unsupportedActionCount++;
            continue;
          }

          const initiallyActive = options.isInitiallyActive(targetName);
          const mode = readNumber(action.data, 'mode', 0);
          const onValue = mode === 0 ? 1 : mode === 1 ? 0 : mode === 2 ? (initiallyActive ? 0 : 1) : NaN;
          const offValue = initiallyActive ? 1 : 0;
          if (!Number.isFinite(onValue)) {
            unsupportedActionCount++;
            continue;
          }
          if (Math.abs(onValue - offValue) > 0.0001) {
            targetMap.set('mesh:' + targetName, {
              type: 'mesh',
              targetName,
              onValue,
              offValue,
            });
          }
        } else if (action.className === 'BlendShapeAction') {
          const blendShape = (readScalar(action.data, 'blendShape') ?? '').trim();
          const rawValue = readNumber(action.data, 'blendShapeValue', 100);
          if (!blendShape || !Number.isFinite(rawValue)) {
            unsupportedActionCount++;
            continue;
          }

          const allRenderers = readBoolean(action.data, 'allRenderers', true);
          let rendererName: string | undefined;
          if (!allRenderers) {
            const rendererRef = readObjectReference(action.data, 'renderer');
            rendererName = rendererRef
              ? options.resolveObjectRef(rendererRef.fileId, rendererRef.guid)
              : undefined;
            if (!rendererName) {
              unsupportedActionCount++;
              continue;
            }
          }
          const target: VrcActionTarget = {
            type: 'blendshape',
            targetName: blendShape,
            onValue: normalizeWeight(rawValue),
            offValue: 0,
            rendererName,
          };
          targetMap.set(
            'blendshape:' + blendShape + ':' + (rendererName ? rendererName.toLowerCase() : '*'),
            target
          );
        } else if (action.className === 'AnimationClipAction') {
          const guid = parseAnimationGuid(action.data);
          const targets = guid ? options.resolveAnimationTargets(guid) : [];
          if (targets.length === 0) {
            unsupportedActionCount++;
            continue;
          }
          for (const target of targets) {
            const key = target.type + ':' + target.targetName + ':' + (target.rendererName ?? '*');
            targetMap.set(key, target);
          }
        } else {
          unsupportedActionCount++;
        }
      }

      const targets = Array.from(targetMap.values());
      const defaultSliderValue = Math.max(0, Math.min(1, readNumber(feature.data, 'defaultSliderValue', 0)));
      const defaultValue = supportsSlider
        ? defaultSliderValue
        : readBoolean(feature.data, 'defaultOn') ? 1 : 0;
      const exclusiveTags = readBoolean(feature.data, 'enableExclusiveTag')
        ? (readScalar(feature.data, 'exclusiveTag') ?? '')
            .split(',')
            .map((tag) => tag.trim())
            .filter(Boolean)
        : [];
      const exclusiveOffState = readBoolean(feature.data, 'exclusiveOffState');
      const standaloneExclusiveOff = exclusiveOffState && exclusiveTags.length > 0;

      if (targets.length === 0 && !standaloneExclusiveOff) {
        unsupportedControls++;
        continue;
      }

      const folderHint = pathParts.folderHint ?? 'VRCFury';
      const category = options.classifyCategory(
        pathParts.label + ' ' + menuPath,
        folderHint,
        supportsSlider
      );
      const assetScope = options.assetGuid?.slice(0, 12) ?? 'unscoped';
      const idSlug = (assetScope + '_' + componentId + '_' + menuPath + '_' + feature.rid)
        .replace(/[^a-zA-Z0-9_-]+/g, '_');

      controls.push({
        id: 'vrcfury:' + idSlug,
        label: pathParts.label,
        folderHint,
        category,
        supportsSlider,
        defaultValue,
        targets,
        source: 'vrcfury',
        exclusiveTags,
        exclusiveOffState,
      });

      componentsScanned++;
      if (unsupportedActionCount > 0) unsupportedControls++;
    }
  }

  return { controls, menuRoots, componentsScanned, unsupportedControls, ignoredControls };
}

/**
 * Apply one toggle value while enforcing any VRCFury exclusive-tag group it belongs to.
 * The callback must update both the scene target and the item's active/value fields.
 */
export function applyExclusiveToggleValue(
  toggles: ModelToggleItem[],
  item: ModelToggleItem,
  rawValue: number,
  applyValue: (target: ModelToggleItem, value: number) => void
): void {
  const value = Math.max(0, Math.min(1, rawValue));
  const tags = item.exclusiveTags ?? [];
  if (value > 0.02 && tags.length > 0) {
    const affected = toggles.filter(
      (candidate) =>
        candidate.id !== item.id &&
        (candidate.exclusiveTags ?? []).some((tag) => tags.includes(tag))
    );
    affected.forEach((candidate) => applyValue(candidate, 0));
  }

  applyValue(item, value);
  normalizeExclusiveToggleGroups(toggles, applyValue);
}

export function normalizeExclusiveToggleGroups(
  toggles: ModelToggleItem[],
  applyValue: (item: ModelToggleItem, value: number) => void
): void {
  const allTags = new Set<string>();
  for (const item of toggles) {
    for (const tag of item.exclusiveTags ?? []) allTags.add(tag);
  }

  for (const tag of allTags) {
    const members = toggles.filter((item) => (item.exclusiveTags ?? []).includes(tag));
    const activeChoice = members.find((item) => item.active && !item.exclusiveOffState);
    const offStates = members.filter((item) => item.exclusiveOffState);

    if (activeChoice) {
      members.forEach((item) => {
        if (item.id !== activeChoice.id && item.active) applyValue(item, 0);
      });
    } else if (!offStates.some((item) => item.active) && offStates.length > 0) {
      applyValue(offStates[0], 1);
    }
  }
}
