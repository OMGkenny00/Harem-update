# Avatar importer reference notes

This document records external tools and source behaviour that inform the browser-side UnityPackage importer. These are references, not runtime dependencies. The game continues to load avatars through its own Three.js/WebXR runtime.

## 1. VRCFury: menu controls are action groups

VRCFury's Toggle component is not simply a GameObject visibility checkbox. One menu control can execute several actions together. Its Menu Path supports nested folders (for example, `Clothes/Jacket`), and its Toggle configuration includes a default state, sliders, exclusive tags, and an exclusive-off fallback.

Reference:
- [VRCFury Toggle documentation](https://vrcfury.com/components/toggle/)
- [ToggleBuilder.cs](https://github.com/VRCFury/VRCFury/blob/40c68267d5cfed428da2f5bdc1d03b8c5e6a3cf0/com.vrcfury.vrcfury/Editor-Avatars/Feature/ToggleBuilder.cs)
- [ObjectToggleActionBuilder.cs](https://github.com/VRCFury/VRCFury/blob/40c68267d5cfed428da2f5bdc1d03b8c5e6a3cf0/com.vrcfury.vrcfury/Editor-Avatars/Actions/ObjectToggleActionBuilder.cs)
- [ObjectToggleAction.cs](https://github.com/VRCFury/VRCFury/blob/40c68267d5cfed428da2f5bdc1d03b8c5e6a3cf0/com.vrcfury.vrcfury/Runtime/Model/StateAction/ObjectToggleAction.cs)

Important implementation detail:
- `TurnOn` produces an enabled state of 1 and an off state of 0.
- `TurnOff` produces an enabled state of 0 and an off state of 1.
- The legacy `Toggle` mode flips the object's authored active state.
- VRCFury explicitly builds the off clip as the inverse of the enabled clip. Therefore, a TurnOn action must not be discarded merely because the object starts active, and a TurnOff action must not be discarded merely because it starts inactive.
- A single feature can have several actions, and unsupported actions must not cause supported actions on the same control to disappear silently.
- Exclusive tags identify mutually exclusive choices. An exclusive-off item is the fallback choice when no other item in the group is active.
- Separate Local State represents a distinct local action set and remote action set. Because this app controls the local avatar, the browser importer uses the local action set exactly when that option is enabled. An intentionally empty local action set must not fall back to the remote action set.

The browser importer must preserve the menu label and folder, default state, all resolvable actions, exclusive-group metadata, and a visible warning for actions it cannot execute.

## 2. Modular Avatar: bake to a copy

Modular Avatar documents a Manual Bake Avatar operation that creates a copy of the avatar with its transformations applied. The documentation specifically mentions manual baking for non-VRChat platforms and debugging.

Reference:
- [Modular Avatar — Manual processing](https://modular-avatar.nadena.dev/docs/manual-processing)

The useful design lesson is to separate source interpretation from runtime loading. A conversion stage should resolve editor-time components and produce a stable, simplified avatar representation. We are not adding Modular Avatar as a browser dependency.

## 3. vrc3cvr: run conversion after Unity build hooks

vrc3cvr is a Unity Editor converter from VRChat SDK3 avatars to ChilloutVR. Its maintained fork documents an automatic upload path through the ChilloutVR control panel: the conversion runs during upload, after VRCFury, Modular Avatar and other VRChat SDK build-hook tools have had a chance to bake their changes. It also offers a manual conversion mode for inspecting the result in Unity.

Reference:
- [Narazaka/vrc3cvr README](https://github.com/Narazaka/vrc3cvr)

This is a particularly useful architectural precedent: avatar feature systems are baked by their native Unity build hooks first, then the converter reads the resulting avatar and creates output for another runtime. The converter is still target-specific to ChilloutVR; it is not a general UnityPackage-to-GLB/VRM exporter and should not be treated as a browser runtime dependency.

## 4. AvatarBridge: conversion reports and explicit limitations

AvatarBridge is a Unity Editor converter for moving VRChat avatars to ChilloutVR. Its documentation describes baking VRCFury and Modular Avatar before conversion, translating supported components, and generating reports that distinguish completed, approximated, skipped, warning and error cases. It also stresses that an editor conversion does not prove that the avatar behaves correctly in the target application; in-game testing is still required.

Reference:
- [AvatarBridge repository and documentation](https://github.com/MrTactical/AvatarBridge)

The useful patterns for our importer are:
- Do not silently drop unsupported features.
- Report which actions were resolved, approximated or skipped.
- Keep diagnostics attached to a specific avatar import.
- Treat a successful parse/build as necessary but not sufficient; representative avatars still need runtime testing.

AvatarBridge itself is a Unity Editor tool, not something to embed in our Three.js application.

## 5. AssetRipper and UnityPy: inspection and extraction tools

These projects are useful references for reading Unity serialized assets, resolving dependencies, inspecting object types and exporting assets.

References:
- [AssetRipper](https://github.com/AssetRipper/AssetRipper)
- [UnityPy](https://github.com/UnityPy-Org/UnityPy)

They are valuable for understanding Unity file structures and validating extraction assumptions. They are not substitutes for Unity Editor's full import/build lifecycle or for running arbitrary creator-provided editor scripts and package integrations.

## 6. Consequences for our importer

The importer should be organized as a staged pipeline:

1. **Package inventory:** enumerate assets, metadata, GUIDs and file IDs.
2. **Avatar root selection:** identify the intended active avatar prefab and its dependency graph.
3. **Reference resolution:** resolve hierarchy objects, meshes, clips, materials and texture references without relying on broad name guesses wherever stable identifiers are available.
4. **Feature extraction:** interpret VRChat menus, VRCFury, Modular Avatar and common Unity animation structures.
5. **Normalization:** preserve transform hierarchy, scale, rig/skin binding, material state, prefab defaults and supported toggle actions.
6. **Validation report:** record resolved, partial, unsupported and ambiguous components.
7. **Runtime load:** deliver a normalized avatar to the existing Three.js/WebXR runtime.

Current browser-side importer work is an incremental implementation of this pipeline. It does not yet execute the Unity Editor AssetDatabase/import pipeline, arbitrary editor scripts, or every VRCFury/Modular Avatar feature.

## 7. Current regression coverage added from these references

The VRCFury parser tests cover:
- nested menu paths and Full Controller menu roots;
- object, blendshape and animation-clip actions on one control;
- TurnOn and TurnOff inverse states, including when the object's authored active state already matches the enabled action;
- legacy Toggle behaviour;
- partial controls with an unsupported action;
- exclusive tags and the exclusive-off fallback;
- filtering of unsupported VRChat-only menu entries.

The folder-level batch UI now honours exclusive groups rather than bypassing them. The VR toggle cards also display the resolved target names, identify the originating control system (VRC, FURY or MA), and identify partial VRCFury controls. A post-load audit records mesh/skeleton counts, material and texture counts, visible character height, partial controls and unresolved menu controls.

These tests validate parsing and state mapping. They do not replace testing actual UnityPackages and spawned avatars on Quest.
