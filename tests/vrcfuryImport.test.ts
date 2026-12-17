import assert from 'node:assert/strict';
import { parseVrcFuryToggleComponents } from '../src/engine/vrcfuryImport';

const ANIMATION_GUID = '22222222222222222222222222222222';

const unityYaml = [
  '--- !u!114 &1000',
  'MonoBehaviour:',
  '  m_GameObject: {fileID: 1}',
  '  m_Enabled: 1',
  '  content: {rid: 1}',
  '  references:',
  '    version: 2',
  '    RefIds:',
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
  '    - rid: 4',
  '      type: {class: AnimationClipAction, ns: VF.Model.StateAction, asm: VRCFury}',
  '      data:',
  '        clip:',
  '          id: "22222222222222222222222222222222:7400000"',
  '          objRef: {fileID: 7400000, guid: 22222222222222222222222222222222, type: 2}',
  '--- !u!114 &1001',
  'MonoBehaviour:',
  '  m_GameObject: {fileID: 2}',
  '  m_Enabled: 1',
  '  content: {rid: 5}',
  '  references:',
  '    version: 2',
  '    RefIds:',
  '    - rid: 5',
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
  '--- !u!114 &1002',
  'MonoBehaviour:',
  '  m_GameObject: {fileID: 3}',
  '  m_Enabled: 1',
  '  content: {rid: 6}',
  '  references:',
  '    version: 2',
  '    RefIds:',
  '    - rid: 6',
  '      type: {class: Toggle, ns: VF.Model.Feature, asm: VRCFury}',
  '      data:',
  '        name: GoGo Loco',
  '        state:',
  '          actions: []',
  '        slider: 0',
  '--- !u!114 &1003',
  'MonoBehaviour:',
  '  m_GameObject: {fileID: 4}',
  '  m_Enabled: 1',
  '  content: {rid: 7}',
  '  references:',
  '    version: 2',
  '    RefIds:',
  '    - rid: 7',
  '      type: {class: Toggle, ns: VF.Model.Feature, asm: VRCFury}',
  '      data:',
  '        name: Desktop Only/Move',
  '        state:',
  '          actions:',
  '          - rid: 8',
  '        slider: 0',
  '    - rid: 8',
  '      type: {class: ObjectToggleAction, ns: VF.Model.StateAction, asm: VRCFury}',
  '      data:',
  '        obj: {fileID: 201, guid: 11111111111111111111111111111111, type: 3}',
  '        mode: 0',
  '        desktopActive: 1',
  '        androidActive: 0',
].join('\n');

const parsed = parseVrcFuryToggleComponents(unityYaml, {
  resolveObjectRef: (fileId) => {
    if (fileId === '200') return 'CoatMesh';
    if (fileId === '201') return 'DesktopMesh';
    return undefined;
  },
  resolveAnimationTargets: (guid) =>
    guid === ANIMATION_GUID
      ? [{ type: 'mesh', targetName: 'AnimatedMesh', onValue: 1, offValue: 0 }]
      : [],
  isInitiallyActive: (targetName) => targetName === 'CoatMesh',
  classifyCategory: () => 'outfits',
});

console.log('VRCFury parser debug:', JSON.stringify(parsed, null, 2));

const coat = parsed.controls.find((control) => control.label === 'Coat');
assert.ok(coat, 'regular VRCFury toggle is imported');
assert.equal(coat.folderHint, 'Clothes', 'nested menu path is preserved');
assert.equal(coat.defaultValue, 0, 'default-off state is preserved');
assert.deepEqual(coat.exclusiveTags, ['wardrobe'], 'exclusive tag is preserved');
assert.equal(coat.targets.length, 3, 'object, blendshape and animation actions are resolved');

const objectTarget = coat.targets.find((target) => target.type === 'mesh' && target.targetName === 'CoatMesh');
assert.ok(objectTarget, 'object target is resolved');
assert.equal(objectTarget.onValue, 0, 'TurnOff action disables the object while active');
assert.equal(objectTarget.offValue, 1, 'off state restores original prefab visibility');

const blendshapeTarget = coat.targets.find((target) => target.type === 'blendshape');
assert.ok(blendshapeTarget, 'blendshape action is resolved');
assert.equal(blendshapeTarget.onValue, 0.75, 'blendshape weight is normalized to 0..1');

assert.ok(coat.targets.some((target) => target.targetName === 'AnimatedMesh'),
  'nested GUID-wrapped animation clip reference is resolved');

const exclusiveOff = parsed.controls.find((control) => control.label === 'None');
assert.ok(exclusiveOff, 'exclusive-off menu item is retained without direct state actions');
assert.equal(exclusiveOff.exclusiveOffState, true, 'exclusive-off state metadata is retained');
assert.equal(exclusiveOff.targets.length, 0, 'exclusive-off control requires no direct target');

assert.equal(parsed.controls.some((control) => control.label === 'GoGo Loco'), false,
  'GoGo Loco locomotion control is omitted');
assert.equal(parsed.controls.some((control) => control.label === 'Move'), false,
  'desktop-only control is omitted from Quest/WebXR import');
assert.equal(parsed.ignoredControls, 1, 'ignored VRChat-only menu controls are counted');

console.log('VRCFury importer tests passed.');
