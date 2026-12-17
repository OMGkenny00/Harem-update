import assert from 'node:assert/strict';
import {
  applyExclusiveToggleValue,
  parseVrcFuryToggleComponents,
} from '../src/engine/vrcfuryImport';
import type { ModelToggleItem } from '../src/types/sanctuary';

const SCRIPT_GUID = 'd9e94e501a2d4c95bff3d5601013d923';
const ANIMATION_GUID = '22222222222222222222222222222222';
const MENU_GUID = '33333333333333333333333333333333';
const GOGO_MENU_GUID = '44444444444444444444444444444444';

const componentHeader = (id: number, gameObjectId: number, contentRid: number) => [
  `--- !u!114 &${id}`,
  'MonoBehaviour:',
  `  m_GameObject: {fileID: ${gameObjectId}}`,
  '  m_Enabled: 1',
  `  m_Script: {fileID: 11500000, guid: ${SCRIPT_GUID}, type: 3}`,
  `  content: {rid: ${contentRid}}`,
  '  references:',
  '    version: 2',
  '    RefIds:',
];

const unityYaml = [
  ...componentHeader(1000, 1, 1),
  '    - rid: 1',
  '      type: {class: Toggle, ns: VF.Model.Feature, asm: VRCFury}',
  '      data:',
  '        name: Clothes/Coat',
  '        state:',
  '          actions:',
  '          - rid: 2',
  '          - rid: 3',
  '          - rid: 4',
  '        slider: 0',
  '        defaultOn: 0',
  '        enableExclusiveTag: 1',
  '        exclusiveTag: wardrobe',
  '    - rid: 2',
  '      type: {class: ObjectToggleAction, ns: VF.Model.StateAction, asm: VRCFury}',
  '      data:',
  '        obj: {fileID: 200, guid: 11111111111111111111111111111111, type: 3}',
  '        mode: 1',
  '    - rid: 3',
  '      type: {class: BlendShapeAction, ns: VF.Model.StateAction, asm: VRCFury}',
  '      data:',
  '        blendShape: Smile',
  '        blendShapeValue: 75',
  '        allRenderers: 0',
  '        renderer: {fileID: 300, guid: 11111111111111111111111111111111, type: 3}',
  '    - rid: 4',
  '      type: {class: AnimationClipAction, ns: VF.Model.StateAction, asm: VRCFury}',
  '      data:',
  '        clip:',
  `          id: "${ANIMATION_GUID}:7400000"`,
  `          objRef: {fileID: 7400000, guid: ${ANIMATION_GUID}, type: 2}`,
  ...componentHeader(1001, 2, 10),
  '    - rid: 10',
  '      type: {class: FullController, ns: VF.Model.Feature, asm: VRCFury}',
  '      data:',
  '        menus:',
  `        - menu: {fileID: 11400000, guid: ${MENU_GUID}, type: 2}`,
  '          prefix: Extras',
  `        - menu: {fileID: 11400000, guid: ${GOGO_MENU_GUID}, type: 2}`,
  '          prefix: GoGo Loco',
  ...componentHeader(1002, 3, 20),
  '    - rid: 20',
  '      type: {class: Toggle, ns: VF.Model.Feature, asm: VRCFury}',
  '      data:',
  '        name: Clothes/None',
  '        state:',
  '          actions: []',
  '        slider: 0',
  '        defaultOn: 0',
  '        enableExclusiveTag: 1',
  '        exclusiveTag: wardrobe',
  '        exclusiveOffState: 1',
  ...componentHeader(1003, 4, 30),
  '    - rid: 30',
  '      type: {class: Toggle, ns: VF.Model.Feature, asm: VRCFury}',
  '      data:',
  '        name: GoGo Loco',
  '        state:',
  '          actions: []',
  '        slider: 0',
  ...componentHeader(1004, 5, 40),
  '    - rid: 40',
  '      type: {class: Toggle, ns: VF.Model.Feature, asm: VRCFury}',
  '      data:',
  '        name: Desktop Only/Move',
  '        state:',
  '          actions:',
  '          - rid: 41',
  '        slider: 0',
  '    - rid: 41',
  '      type: {class: ObjectToggleAction, ns: VF.Model.StateAction, asm: VRCFury}',
  '      data:',
  '        obj: {fileID: 201, guid: 11111111111111111111111111111111, type: 3}',
  '        mode: 0',
  '        desktopActive: 1',
  '        androidActive: 0',
].join('\n');

const parsed = parseVrcFuryToggleComponents(unityYaml, {
  assetGuid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  resolveObjectRef: (fileId) => {
    if (fileId === '200') return 'CoatMesh';
    if (fileId === '201') return 'DesktopMesh';
    if (fileId === '300') return 'FaceRenderer';
    return undefined;
  },
  resolveAnimationTargets: (guid) =>
    guid === ANIMATION_GUID
      ? [{ type: 'mesh', targetName: 'AnimatedMesh', onValue: 1, offValue: 0 }]
      : [],
  isInitiallyActive: (targetName) => targetName === 'CoatMesh',
  classifyCategory: () => 'outfits',
  isUnsupportedMenuPath: (value) => /gogoloco|go[\s_-]*go[\s_-]*loco/i.test(value),
});

const coat = parsed.controls.find((control) => control.label === 'Coat');
assert.ok(coat, 'regular VRCFury toggle is imported');
assert.equal(coat.folderHint, 'Clothes', 'nested menu path is preserved');
assert.equal(coat.defaultValue, 0, 'authored default-off state is preserved');
assert.deepEqual(coat.exclusiveTags, ['wardrobe'], 'exclusive tag is preserved');
assert.equal(coat.source, 'vrcfury', 'source is identified for runtime handling');
assert.equal(coat.targets.length, 3, 'object, renderer-scoped blendshape and animation actions resolve');

const objectTarget = coat.targets.find(
  (target) => target.type === 'mesh' && target.targetName === 'CoatMesh'
);
assert.ok(objectTarget, 'object target is resolved');
assert.equal(objectTarget.onValue, 0, 'TurnOff disables an initially active object');
assert.equal(objectTarget.offValue, 1, 'turning the toggle off restores original active state');

const blendshapeTarget = coat.targets.find((target) => target.type === 'blendshape');
assert.ok(blendshapeTarget, 'blendshape action is resolved');
assert.equal(blendshapeTarget.onValue, 0.75, 'blendshape weight is normalized to 0..1');
assert.equal(blendshapeTarget.rendererName, 'FaceRenderer', 'renderer-specific scope is retained');

assert.ok(
  coat.targets.some((target) => target.targetName === 'AnimatedMesh'),
  'nested GUID-wrapped animation clip reference is resolved'
);

const exclusiveOff = parsed.controls.find((control) => control.label === 'None');
assert.ok(exclusiveOff, 'exclusive-off menu item is retained without direct state actions');
assert.equal(exclusiveOff.exclusiveOffState, true, 'exclusive-off state metadata is retained');
assert.equal(exclusiveOff.targets.length, 0, 'exclusive-off control requires no direct target');

assert.deepEqual(
  parsed.menuRoots,
  [{ guid: MENU_GUID, prefix: 'Extras' }],
  'Full Controller menu roots are imported and unsupported locomotion menus are skipped'
);
assert.equal(parsed.controls.some((control) => control.label === 'GoGo Loco'), false);
assert.equal(parsed.controls.some((control) => control.label === 'Move'), false);
assert.equal(parsed.ignoredControls, 2, 'ignored VRChat-only toggle and Full Controller menu are counted');
assert.equal(parsed.scriptComponentsFound, 5, 'all VRCFury component scripts are detected');
assert.equal(parsed.managedReferenceComponentsFound, 5, 'all VRCFury managed-reference graphs are found');
assert.equal(parsed.toggleFeaturesFound, 4, 'all serialized Toggle features are counted');
assert.equal(parsed.scriptComponentsFound, 5, 'all enabled VRCFury components are discovered');
assert.equal(parsed.managedReferenceComponentsFound, 5, 'all VRCFury serialized reference graphs are found');
assert.equal(parsed.toggleFeaturesFound, 4, 'all serialized toggle feature nodes are counted');

// Verify the same exclusive-group helper used by the runtime.
const makeToggle = (
  id: string,
  active: boolean,
  exclusiveOffState = false
): ModelToggleItem => ({
  id,
  kind: 'vrc',
  category: 'outfits',
  label: id,
  targetName: id,
  active,
  value: active ? 1 : 0,
  supportsSlider: false,
  exclusiveTags: ['wardrobe'],
  exclusiveOffState,
});

const group = [
  makeToggle('shirt-a', true),
  makeToggle('shirt-b', false),
  makeToggle('none', false, true),
];
const applyValue = (item: ModelToggleItem, value: number) => {
  item.value = value;
  item.active = value > 0.02;
};

applyExclusiveToggleValue(group, group[1], 1, applyValue);
assert.equal(group[0].active, false, 'activating a tagged option disables its peer');
assert.equal(group[1].active, true, 'selected option remains active');
assert.equal(group[2].active, false, 'exclusive-off option is disabled while an option is selected');

applyExclusiveToggleValue(group, group[1], 0, applyValue);
assert.equal(group[1].active, false, 'selected option can be disabled');
assert.equal(group[2].active, true, 'exclusive-off option becomes active when no option is selected');

console.log('VRCFury importer tests passed.');
