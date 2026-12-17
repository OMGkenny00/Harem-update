import type {
  ModelToggleItem,
  ToggleCategory,
  VrcActionTarget,
  VrcExtractedControl,
} from '../types/sanctuary';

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
  menuRoots: Array<{ guid: string; prefix: string }>;
  /** Number of enabled VRCFury MonoBehaviours found in the scanned Unity YAML. */
  scriptComponentsFound: number;
  /** Number of those components containing a parsed SerializeReference graph. */
  managedReferenceComponentsFound: number;
  /** Number of Toggle feature nodes, including features later skipped as unsupported. */
  toggleFeaturesFound: number;
  componentsScanned: number;
  unsupportedControls: number;
  ignoredControls: number;
  managedReferenceClassNames: string[];
}

interface ManagedReferenceEntry {
  rid: string;
  className: string;
  namespace: string;
  data: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
}

function unquoteYamlScalar(value: string): string {
  const trimmed = value.trim().replace(/\s+#.*$/, '');
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function readScalar(source: string, key: string): string | undefined {
  const keyPattern = new RegExp('^\\s*' + escapeRegExp(key) + '\\s*:');
  const line = source.split(/\r?\n/).find((candidate) => keyPattern.test(candidate));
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
  const lines = source.split(/\r?\n/);
  const keyPattern = new RegExp('^\\s*' + escapeRegExp(key) + '\\s*:');
  const keyIndex = lines.findIndex((line) => keyPattern.test(line));
  if (keyIndex < 0) return '';

  const parentIndent = lines[keyIndex].match(/^\s*/)?.[0].length ?? 0;
  const output: string[] = [];
  for (let i = keyIndex + 1; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      output.push(line);
      continue;
    }
    const indent = line.match(/^\s*/)?.[0].length ?? 0;
    if (
      indent <= parentIndent &&
      !trimmed.startsWith('-') &&
      /^[A-Za-z_][A-Za-z0-9_]*\s*:/.test(trimmed)
    ) {
      break;
    }
    output.push(line);
  }
  return output.join('\n');
}

function readReferenceIds(source: string): string[] {
  return Array.from(source.matchAll(/\brid:\s*(-?\d+)/g), (match) => match[1]);
}

function parseManagedReferences(componentText: string): Map<string, ManagedReferenceEntry> {
  const output = new Map<string, ManagedReferenceEntry>();
  const markerIndex = componentText.indexOf('RefIds:');
  if (markerIndex < 0) return output;

  const refsText = componentText.slice(markerIndex + 'RefIds:'.length);
  const candidates = Array.from(
    refsText.matchAll(/^([ \t]*)-[ \t]*rid:[ \t]*(-?\d+)[ \t]*$/gm)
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
    const classMatch = entryText.match(/\bclass:\s*([^,}\r\n]+)/);
    const namespaceMatch = entryText.match(/\bns:\s*([^,}\r\n]+)/);
    const data = extractYamlSection(entryText, 'data');
    if (!classMatch || !data) continue;

    const rid = current[2];
    output.set(rid, {
      rid,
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
    '(?:^|\\n)\\s*' + escapeRegExp(key) +
      '\\s*:\\s*\\{[^}]*fileID:\\s*(-?\\d+)(?:,\\s*guid:\\s*([a-fA-F0-9]{32}))?[^}]*\\}',
    'm'
  );
  const inlineMatch = source.match(keyPattern);
  if (inlineMatch && inlineMatch[1] !== '0') {
    return { fileId: inlineMatch[1], guid: inlineMatch[2]?.toLowerCase() };
  }

  // Unity serializes some PPtr values as an expanded YAML mapping:
  // clip:
  //   fileID: 7400000
  //   guid: ...
  const section = extractYamlSection(source, key);
  if (!section) return null;
  const fileIdMatch = section.match(/\bfileID:\s*(-?\d+)/);
  if (!fileIdMatch || fileIdMatch[1] === '0') return null;
  const guidMatch = section.match(/\bguid:\s*([a-fA-F0-9]{32})/);
  return {
    fileId: fileIdMatch[1],
    guid: guidMatch?.[1]?.toLowerCase(),
  };
}

function parseMenuPath(path: string): { label: string; folderHint?: string } {
  const placeholder = '\u0000';
  const parts = path
    .replace(/\\\//g, placeholder)
    .split('/')
    .map((part) => part.replaceAll(placeholder, '/').trim())
    .filter(Boolean);
  const label = parts.pop() ?? path.trim();
  return {
    label,
    folderHint: parts.length > 0 ? parts.join(' / ') : undefined,
  };
}

function normalizeWeight(value: number): number {
  return value > 1.5
    ? Math.max(0, Math.min(1, value / 100))
    : Math.max(0, Math.min(1, value));
}

function parseFullControllerMenuRoots(data: string): Array<{ guid: string; prefix: string }> {
  const menuRefs = Array.from(
    data.matchAll(/^\s*-\s*menu:\s*\{[^}]*guid:\s*([a-fA-F0-9]{32})[^}]*\}/gm)
  );
  const roots: Array<{ guid: string; prefix: string }> = [];
  for (let i = 0; i < menuRefs.length; i++) {
    const current = menuRefs[i];
    const start = current.index ?? 0;
    const end = i + 1 < menuRefs.length
      ? (menuRefs[i + 1].index ?? data.length)
      : data.length;
    const entry = data.slice(start, end);
    roots.push({
      guid: current[1].toLowerCase(),
      prefix: (readScalar(entry, 'prefix') ?? '')
        .split('/')
        .map((part) => part.trim())
        .filter(Boolean)
        .join(' / '),
    });
  }
  return roots;
}

function collectReachableManagedReferences(
  rootRids: string[],
  references: Map<string, ManagedReferenceEntry>
): ManagedReferenceEntry[] {
  const output: ManagedReferenceEntry[] = [];
  const visited = new Set<string>();
  const pending = [...rootRids];

  while (pending.length > 0) {
    const rid = pending.shift()!;
    if (visited.has(rid)) continue;
    visited.add(rid);
    const entry = references.get(rid);
    if (!entry) continue;
    output.push(entry);

    // VRCFury's FullController can be the SerializeReference root while the
    // actual Toggle features are nested below it. Follow managed-reference
    // edges instead of assuming the root itself is the feature to import.
    for (const childRid of readReferenceIds(entry.data)) {
      if (!visited.has(childRid)) pending.push(childRid);
    }
  }

  return output;
}

function parseComponentToggleRefs(componentText: string): string[] {
  const contentMatch = componentText.match(
    /\bcontent:(?:[ \t]*\{\s*rid:\s*(-?\d+)|\r?\n[ \t]+rid:\s*(-?\d+))/
  );
  if (contentMatch) return [contentMatch[1] ?? contentMatch[2]];

  // Legacy VRCFury components stored features in config.features rather than content.
  const configSection = extractYamlSection(componentText, 'config');
  const featureSection = extractYamlSection(configSection, 'features');
  return readReferenceIds(featureSection);
}

export function parseVrcFuryToggleComponents(
  unityYaml: string,
  options: VrcFuryParserOptions
): VrcFuryParseResult {
  const controls: VrcExtractedControl[] = [];
  const menuRoots: Array<{ guid: string; prefix: string }> = [];
  let scriptComponentsFound = 0;
  let managedReferenceComponentsFound = 0;
  let toggleFeaturesFound = 0;
  let componentsScanned = 0;
  let unsupportedControls = 0;
  let ignoredControls = 0;
  const managedReferenceClassNames = new Set<string>();

  const componentBlocks = unityYaml.split(/^--- !u!114 &/m);
  for (let i = 1; i < componentBlocks.length; i++) {
    const componentText = componentBlocks[i];
    if (/m_Enabled:\s*0\b/.test(componentText)) continue;
    if (options.shouldIncludeComponent && !options.shouldIncludeComponent(componentText)) continue;
    const scriptGuid = componentText.match(
      /m_Script:\s*\{[^}]*guid:\s*([a-fA-F0-9]{32})/i
    )?.[1]?.toLowerCase();
    const hasVrcFuryManagedTypes =
      /\bns:\s*VF\.Model\.Feature\b/.test(componentText) ||
      /\bns:\s*VF\.Model\.StateAction\b/.test(componentText) ||
      /m_EditorClassIdentifier:\s*[^\r\n]*VRCFury/i.test(componentText);
    if (scriptGuid !== 'd9e94e501a2d4c95bff3d5601013d923' && !hasVrcFuryManagedTypes) continue;
    scriptComponentsFound++;
    const componentId = componentText.match(/^\s*(\d+)/)?.[1] ?? String(i);

    const references = parseManagedReferences(componentText);
    for (const entry of references.values()) {
      managedReferenceClassNames.add(`${entry.namespace}.${entry.className}`);
    }
    if (references.size === 0) continue;
    managedReferenceComponentsFound++;

    const rootRids = parseComponentToggleRefs(componentText);
    const candidates = rootRids.length > 0
      ? collectReachableManagedReferences(rootRids, references)
      : Array.from(references.values()).filter((entry) => entry.namespace === 'VF.Model.Feature');

    for (const feature of candidates) {
      if (feature.className !== 'FullController') continue;
      for (const root of parseFullControllerMenuRoots(feature.data)) {
        if (!options.isUnsupportedMenuPath?.(root.prefix)) menuRoots.push(root);
        else ignoredControls++;
      }
    }

    const toggleEntries = candidates.filter((entry) =>
      entry.className === 'Toggle' && entry.namespace === 'VF.Model.Feature'
    );
    toggleFeaturesFound += toggleEntries.length;
    if (toggleEntries.length === 0) continue;

    componentsScanned++;
    for (const toggleEntry of toggleEntries) {
      const data = toggleEntry.data;
      const menuPath = readScalar(data, 'name') ?? '';
      if (!menuPath.trim()) {
        ignoredControls++;
        continue;
      }

      const pathParts = parseMenuPath(menuPath);
      if (
        options.isUnsupportedMenuPath?.(menuPath) ||
        /gogo[\s._-]*loco|go[\s._-]*go[\s._-]*loco/i.test(menuPath)
      ) {
        ignoredControls++;
        continue;
      }

      // The web app cannot enforce VRChat's security PIN or emulate a momentary hold-button control.
      if (readBoolean(data, 'securityEnabled') || readBoolean(data, 'holdButton')) {
        ignoredControls++;
        continue;
      }

      const slider = readBoolean(data, 'slider');
      const separateLocal = readBoolean(data, 'separateLocal');
      // This runtime controls the local avatar. When Separate Local State is
      // enabled, use that state exactly—even when it intentionally has no
      // actions. Falling back to remote actions would execute the wrong setup.
      const stateSection = separateLocal
        ? extractYamlSection(data, 'localState')
        : extractYamlSection(data, 'state');
      const stateRefs = readReferenceIds(extractYamlSection(stateSection, 'actions'));
      const targetMap = new Map<string, VrcActionTarget>();
      let unsupportedActionCount = 0;
      const unsupportedActions: string[] = [];
      const markUnsupportedAction = (actionName: string, reason: string) => {
        unsupportedActionCount++;
        unsupportedActions.push(`${actionName}: ${reason}`);
      };

      for (const actionRid of stateRefs) {
        const actionEntry = references.get(actionRid);
        if (!actionEntry || actionEntry.namespace !== 'VF.Model.StateAction') {
          markUnsupportedAction(
            actionEntry?.className ?? `StateAction ${actionRid}`,
            actionEntry ? `unsupported namespace ${actionEntry.namespace || '(missing)'}` : 'referenced managed action was not found'
          );
          continue;
        }

        const actionData = actionEntry.data;
        const androidActive = readBoolean(actionData, 'androidActive');
        const desktopActive = readBoolean(actionData, 'desktopActive');
        if ((androidActive || desktopActive) && !androidActive) {
          // Quest/WebXR is the Android target; desktop-only animation actions do not apply.
          continue;
        }
        if (readBoolean(actionData, 'remoteOnly')) continue;

        if (actionEntry.className === 'ObjectToggleAction') {
          const objectRef = readObjectReference(actionData, 'obj');
          if (!objectRef) {
            markUnsupportedAction('ObjectToggleAction', 'object reference is missing');
            continue;
          }
          const targetName = options.resolveObjectRef(objectRef.fileId, objectRef.guid);
          if (!targetName) {
            markUnsupportedAction('ObjectToggleAction', 'target object could not be resolved');
            continue;
          }

          // Match VRCFury's ObjectToggleActionBuilder exactly. Build() creates
          // the enabled state and BuildOff() creates its inverse; the authored
          // GameObject active state only affects the deprecated Toggle mode.
          const mode = readNumber(actionData, 'mode', 0);
          const initiallyActive = options.isInitiallyActive(targetName);
          let onValue: number;
          let offValue: number;
          switch (mode) {
            case 0: // TurnOn
              onValue = 1;
              offValue = 0;
              break;
            case 1: // TurnOff
              onValue = 0;
              offValue = 1;
              break;
            case 2: // Deprecated Toggle: flip the authored activeSelf value
              onValue = initiallyActive ? 0 : 1;
              offValue = initiallyActive ? 1 : 0;
              break;
            default:
              markUnsupportedAction('ObjectToggleAction', `unknown mode ${mode}`);
              continue;
          }

          targetMap.set('mesh:' + targetName, {
            type: 'mesh',
            targetName,
            onValue,
            offValue,
          });
        } else if (actionEntry.className === 'BlendShapeAction') {
          const blendShape = readScalar(actionData, 'blendShape');
          if (!blendShape) {
            markUnsupportedAction('BlendShapeAction', 'blendshape name is missing');
            continue;
          }
          const weight = normalizeWeight(readNumber(actionData, 'blendShapeValue', 100));
          const allRenderers = readBoolean(actionData, 'allRenderers', true);
          let rendererName: string | undefined;
          if (!allRenderers) {
            const rendererRef = readObjectReference(actionData, 'renderer');
            rendererName = rendererRef
              ? options.resolveObjectRef(rendererRef.fileId, rendererRef.guid)
              : undefined;
            if (!rendererName) {
              markUnsupportedAction('BlendShapeAction', 'renderer-specific target could not be resolved');
              continue;
            }
          }
          targetMap.set('blendshape:' + blendShape + ':' + (rendererName ?? '*'), {
            type: 'blendshape',
            targetName: blendShape,
            onValue: weight,
            offValue: 0,
            rendererName,
          });
        } else if (actionEntry.className === 'AnimationClipAction') {
          const clipSection = extractYamlSection(actionData, 'clip');
          const clipRef = readObjectReference(actionData, 'clip');
          const wrappedObjectRef = readObjectReference(clipSection, 'objRef');
          const wrappedId = readScalar(clipSection, 'id');
          const wrappedIdGuid = wrappedId?.match(/[a-fA-F0-9]{32}/)?.[0]?.toLowerCase();
          const clipGuidMatch =
            clipSection.match(/\bguid:\s*([a-fA-F0-9]{32})/) ??
            actionData.match(/\bclip:\s*\{[^}]*guid:\s*([a-fA-F0-9]{32})/);
          const guid =
            clipRef?.guid ??
            wrappedObjectRef?.guid ??
            wrappedIdGuid ??
            clipGuidMatch?.[1]?.toLowerCase();
          const animationTargets = guid ? options.resolveAnimationTargets(guid) : [];
          if (animationTargets.length === 0) {
            markUnsupportedAction('AnimationClipAction', 'clip reference or animated targets could not be resolved');
            continue;
          }
          for (const target of animationTargets) {
            const key = target.type + ':' + target.targetName + ':' + (target.rendererName ?? '*');
            targetMap.set(key, target);
          }
        } else {
          markUnsupportedAction(actionEntry.className || 'Unknown action', 'action type is not supported by the browser runtime');
        }
      }

      const targets = Array.from(targetMap.values());
      const defaultSliderValue = Math.max(0, Math.min(1, readNumber(data, 'defaultSliderValue', 0)));
      const defaultOn = readBoolean(data, 'defaultOn');
      const defaultValue = slider ? defaultSliderValue : defaultOn ? 1 : 0;
      const exclusiveTags = readBoolean(data, 'enableExclusiveTag')
        ? (readScalar(data, 'exclusiveTag') ?? '')
            .split(',')
            .map((tag) => tag.trim())
            .filter(Boolean)
        : [];
      const exclusiveOffState = readBoolean(data, 'exclusiveOffState');

      // A VRCFury exclusive-off entry may intentionally have no state actions:
      // its purpose is to switch the other tagged controls off.
      const isStandaloneExclusiveOff = exclusiveOffState && exclusiveTags.length > 0;
      if (targets.length === 0 && !isStandaloneExclusiveOff) {
        unsupportedControls++;
        continue;
      }

      const supportsSlider = slider;
      const category = options.classifyCategory(
        pathParts.label + ' ' + menuPath,
        pathParts.folderHint ?? '',
        supportsSlider
      );
      const assetScope = options.assetGuid?.slice(0, 12) ?? 'unscoped';
      const idSlug = (assetScope + '_' + componentId + '_' + menuPath + '_' + toggleEntry.rid)
        .replace(/[^a-zA-Z0-9_-]+/g, '_');

      controls.push({
        id: 'vrcfury:' + idSlug,
        label: pathParts.label,
        folderHint: pathParts.folderHint,
        category,
        supportsSlider,
        defaultValue,
        targets,
        source: 'vrcfury',
        exclusiveTags,
        exclusiveOffState,
        unsupportedActions: unsupportedActions.length > 0 ? unsupportedActions : undefined,
      });

      if (unsupportedActionCount > 0) unsupportedControls++;
    }
  }

  return {
    controls,
    menuRoots,
    scriptComponentsFound,
    managedReferenceComponentsFound,
    toggleFeaturesFound,
    componentsScanned,
    unsupportedControls,
    ignoredControls,
    managedReferenceClassNames: Array.from(managedReferenceClassNames).sort(),
  };
}


/**
 * Apply one toggle value while enforcing VRCFury exclusive-tag groups.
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
      continue;
    }

    // "None" is a real menu choice: keep exactly one exclusive-off control
    // selected whenever no ordinary member of the group is active.
    const activeOffState = offStates.find((item) => item.active) ?? offStates[0];
    if (activeOffState) {
      offStates.forEach((item) => {
        if (item.id !== activeOffState.id && item.active) applyValue(item, 0);
      });
      if (!activeOffState.active) applyValue(activeOffState, 1);
    }
  }
}
