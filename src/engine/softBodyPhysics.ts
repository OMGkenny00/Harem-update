import { VRM } from '@pixiv/three-vrm';
import * as THREE from 'three';
import { ModelToggleItem } from '../types/sanctuary';

export type MeshPhysicsRole =
  | 'hair'
  | 'cloth_flow'
  | 'cloth_top'
  | 'cloth_fitted'
  | 'body'
  | 'none';

export interface MappedStructuralBones {
  hips: THREE.Object3D | null;
  spine: THREE.Object3D | null;
  chest: THREE.Object3D | null;
  head: THREE.Object3D | null;
  leftEye: THREE.Object3D | null;
  rightEye: THREE.Object3D | null;
  leftUpperArm: THREE.Object3D | null;
  leftLowerArm: THREE.Object3D | null;
  leftHand: THREE.Object3D | null;
  rightUpperArm: THREE.Object3D | null;
  rightLowerArm: THREE.Object3D | null;
  rightHand: THREE.Object3D | null;
  leftUpperLeg: THREE.Object3D | null;
  leftLowerLeg: THREE.Object3D | null;
  leftFoot: THREE.Object3D | null;
  rightUpperLeg: THREE.Object3D | null;
  rightLowerLeg: THREE.Object3D | null;
  rightFoot: THREE.Object3D | null;
}

export interface SoftPhysicsUniforms {
  uPhysTime: { value: number };
  uBodyScale: { value: number };
  uFloorY: { value: number };
  uWindAmp: { value: number };
  uWindDir: { value: THREE.Vector3 };
  uHairLagW: { value: THREE.Vector3 };
  uClothLagW: { value: THREE.Vector3 };
  uClothFlare: { value: number };
  uClothRippleAmp: { value: number };
  uBoobDispL: { value: THREE.Vector3 };
  uBoobDispR: { value: THREE.Vector3 };
  uButtDisp: { value: THREE.Vector3 };
  uHeadCenterW: { value: THREE.Vector3 };
  uHeadRadius: { value: number };
  uChestCenterW: { value: THREE.Vector3 };
  uChestRadius: { value: number };
  uPelvisCenterW: { value: THREE.Vector3 };
  uPelvisRadius: { value: number };
  uLThighTopW: { value: THREE.Vector3 };
  uLThighBotW: { value: THREE.Vector3 };
  uRThighTopW: { value: THREE.Vector3 };
  uRThighBotW: { value: THREE.Vector3 };
  uThighRadius: { value: number };
}

export interface SoftBodySpringState {
  initialized: boolean;
  prevHeadPosW: THREE.Vector3;
  prevChestPosW: THREE.Vector3;
  prevPelvisPosW: THREE.Vector3;
  prevHeadVelW: THREE.Vector3;
  prevChestVelW: THREE.Vector3;
  prevPelvisVelW: THREE.Vector3;
  prevChestQuat: THREE.Quaternion;
  prevPelvisQuat: THREE.Quaternion;
  hairLagW: THREE.Vector3;
  hairLagVelW: THREE.Vector3;
  clothLagW: THREE.Vector3;
  clothLagVelW: THREE.Vector3;
  clothFlare: number;
  clothRippleAmp: number;
  boobDispL: THREE.Vector3;
  boobVelL: THREE.Vector3;
  boobDispR: THREE.Vector3;
  boobVelR: THREE.Vector3;
  buttDisp: THREE.Vector3;
  buttVel: THREE.Vector3;
  prevThrustVal: number;
}

const RIGID_EXCLUDE_RE =
  /(?:eye(?:ball|lash|brow|s)?|lash|brow|iris|pupil|cornea|tear|highlight|teeth|tooth|tongue|gums|mouth|nail|shoe|boot|heel|sandal|sneaker|slipper|footwear|sole|sock_?sole|glass|glasses|goggle|visor|monocle|mask|helmet|crown|tiara|halo|headset|headphone|earphone|ring|watch|bracelet|anklet|necklace|choker_?ring|piercing|sword|katana|gun|pistol|rifle|wand|staff|shield|prop_|phone|umbrella|collider|shadowplane|__proxy)/i;

const HAIR_RE =
  /hair|kami|bang|maegami|ushiro|yoko|ponytail|twin(?:tail)?|pigtail|ahoge|braid|bun\b|lock|strand|wig|fringe|sideburn|back_?hair|front_?hair|side_?hair|fluff|kemono_?ear|cat_?ear|fox_?ear|bunny_?ear|rabbit_?ear|wolf_?ear|dog_?ear/i;

const FLOW_CLOTH_RE =
  /skirt|dress|onepiece|gown|tutu|coat|trench|cape|cloak|mantle|kimono|yukata|hakama|apron|sash|ribbon|bow\b|necktie|tie\b|scarf|shawl|stole|veil|frill|ruffle|lace|hem|pleat|tassel|tail|wing|feather|sleeve|cuff|poncho|drape|overskirt|loincloth|wrap/i;

const TOP_CLOTH_RE =
  /shirt|blouse|top\b|sweater|hoodie|jacket|cardigan|blazer|vest|tunic|uniform|pullover|crop_?top|camisole|tank_?top|corset|cloth|garment|outfit|costume|fabric|suit/i;

const FITTED_CLOTH_RE =
  /bra\b|_bra\b|bikini|lingerie|underwear|pantie|panties|thong|gstring|g_string|bodysuit|leotard|swimsuit|swim|negligee|slip|babydoll|shorts|pants|trouser|jeans|legging|stocking|tights|socks|harness|latex/i;

const BODY_RE =
  /^(?:body|base(?:_?body)?|torso|skin|nude|naked|flesh|bust|breast|boob|oppai|butt|glute|hip)/i;

export function classifyNameRole(
  name: string,
  toggleCategory?: string
): MeshPhysicsRole {
  const clean = name.trim();
  if (!clean) return 'none';

  // Special allowance: ribbon/tie/scarf on collar or hair still flows
  const isFlowAccent = FLOW_CLOTH_RE.test(clean);
  if (RIGID_EXCLUDE_RE.test(clean) && !isFlowAccent) {
    return 'none';
  }

  if (HAIR_RE.test(clean)) {
    return 'hair';
  }
  if (isFlowAccent) {
    return 'cloth_flow';
  }
  if (FITTED_CLOTH_RE.test(clean)) {
    return 'cloth_fitted';
  }
  if (TOP_CLOTH_RE.test(clean)) {
    return 'cloth_top';
  }
  if (BODY_RE.test(clean) || /breast|boob|oppai|bust|butt|ass\b|glute|torso|body|skin/i.test(clean)) {
    return 'body';
  }

  // Fallback by explicit toggle category from VRChat / Unity metadata
  if (toggleCategory === 'hair') {
    if (/hat|cap|beret|beanie|ear|horn/i.test(clean)) {
      return /ear/i.test(clean) ? 'hair' : 'none';
    }
    return 'hair';
  }
  if (toggleCategory === 'outfits') {
    return 'cloth_top';
  }
  if (toggleCategory === 'nsfw') {
    if (/toy|vib|plug|penetrator|strapon/i.test(clean)) return 'none';
    return 'cloth_fitted';
  }
  if (toggleCategory === 'accessories') {
    if (/tail|wing|scarf|ribbon|cape|cloak|feather|tassel/i.test(clean)) {
      return 'cloth_flow';
    }
    return 'none';
  }

  return 'none';
}

function mergeRoles(a: MeshPhysicsRole, b: MeshPhysicsRole): MeshPhysicsRole {
  if (a === 'none') return b;
  if (b === 'none') return a;
  const rank: Record<MeshPhysicsRole, number> = {
    none: 0,
    body: 1,
    cloth_fitted: 2,
    cloth_top: 3,
    cloth_flow: 4,
    hair: 5,
  };
  return rank[b] > rank[a] ? b : a;
}

export function buildMeshRoleMap(
  visualRoot: THREE.Object3D,
  toggles: ModelToggleItem[]
): Map<THREE.Mesh, MeshPhysicsRole> {
  const roleByMeshName = new Map<string, MeshPhysicsRole>();

  const noteName = (meshName: string, role: MeshPhysicsRole) => {
    if (!meshName || role === 'none') return;
    const key = meshName.toLowerCase();
    const prev = roleByMeshName.get(key) ?? 'none';
    roleByMeshName.set(key, mergeRoles(prev, role));
  };

  for (let i = 0; i < toggles.length; i++) {
    const t = toggles[i];
    if (t.kind === 'mesh') {
      const r1 = classifyNameRole(t.targetName, t.category);
      const r2 = classifyNameRole(t.label, t.category);
      noteName(t.targetName, mergeRoles(r1, r2));
    } else if (t.kind === 'vrc' && t.vrcTargets) {
      const labelRole = classifyNameRole(t.label, t.category);
      for (let j = 0; j < t.vrcTargets.length; j++) {
        const vt = t.vrcTargets[j];
        if (vt.type === 'mesh') {
          const targetRole = classifyNameRole(vt.targetName, t.category);
          noteName(vt.targetName, mergeRoles(targetRole, labelRole));
        }
      }
    }
  }

  const result = new Map<THREE.Mesh, MeshPhysicsRole>();
  visualRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh || obj instanceof THREE.SkinnedMesh)) return;
    if (/^(?:__proxy|shadowplane)/i.test(obj.name)) return;

    let role = roleByMeshName.get((obj.name || '').toLowerCase()) ?? 'none';
    if (role === 'none') {
      role = classifyNameRole(obj.name || '');
    }

    // Check material names when mesh name is generic (e.g. "Mesh_0" or combined FBX mesh)
    if (role === 'none') {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (let m = 0; m < mats.length; m++) {
        if (mats[m]?.name) {
          role = mergeRoles(role, classifyNameRole(mats[m].name));
        }
      }
    }

    // If still unclassified and it's a SkinnedMesh spanning upper chest/hips, treat as anatomical body candidate
    if (role === 'none' && obj instanceof THREE.SkinnedMesh) {
      const matNames = (Array.isArray(obj.material) ? obj.material : [obj.material])
        .map((m) => m?.name || '')
        .join(' ');
      if (!RIGID_EXCLUDE_RE.test(obj.name + ' ' + matNames)) {
        role = 'body';
      }
    }

    result.set(obj, role);
  });

  return result;
}

/**
 * Inspect skin weights of Hair/Cloth meshes + geometry groups and spatial breast/glute bones
 * so secondary bone chains without explicit "hair"/"skirt" names still simulate!
 */
export function discoverExtraSkinPhysicsBones(
  meshRoleMap: Map<THREE.Mesh, MeshPhysicsRole>,
  mapped: MappedStructuralBones,
  excludedBones: Set<THREE.Object3D>,
  existingOut: Map<THREE.Object3D, 'hair' | 'cloth' | 'boob' | 'ass'>
): void {
  const structuralSet = new Set<THREE.Object3D>();
  Object.values(mapped).forEach((b) => {
    if (b) structuralSet.add(b);
  });

  const ignoreStructuralRe =
    /^(?:root|armature|hips|pelvis|spine\d*|chest|upper_?chest|neck|head|clavicle|shoulder|upper_?arm|lower_?arm|fore_?arm|hand|wrist|upper_?leg|lower_?leg|thigh|shin|calf|foot|ankle|eye|lash|brow|jaw|tongue|finger|thumb|index|middle|ring|pinky|toe)/i;

  const isEligibleSecondaryBone = (b: THREE.Object3D): boolean => {
    if (!b || excludedBones.has(b) || structuralSet.has(b)) return false;
    if (!b.parent) return false;
    if (ignoreStructuralRe.test(b.name || '')) return false;
    return true;
  };

  meshRoleMap.forEach((baseRole, mesh) => {
    if (!(mesh instanceof THREE.SkinnedMesh)) return;
    const geom = mesh.geometry;
    const skel = mesh.skeleton;
    if (!geom || !skel || !skel.bones.length) return;

    const skinIdxAttr = geom.getAttribute('skinIndex');
    const skinWtAttr = geom.getAttribute('skinWeight');
    if (!skinIdxAttr || !skinWtAttr) return;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const groups = geom.groups && geom.groups.length > 0 ? geom.groups : null;
    const indexAttr = geom.getIndex();

    const boneWeightAccum = new Float32Array(skel.bones.length);
    const boneRoleCounts: Record<'hair' | 'cloth', Float32Array> = {
      hair: new Float32Array(skel.bones.length),
      cloth: new Float32Array(skel.bones.length),
    };

    const getGroupRole = (triVertexStart: number, triVertexEnd: number): MeshPhysicsRole => {
      if (!groups) return baseRole;
      for (let g = 0; g < groups.length; g++) {
        const grp = groups[g];
        if (triVertexStart >= grp.start && triVertexEnd <= grp.start + grp.count) {
          const mat = mats[grp.materialIndex];
          if (mat?.name) {
            const mr = classifyNameRole(mat.name);
            if (mr !== 'none') return mr;
          }
          return baseRole;
        }
      }
      return baseRole;
    };

    if (groups && mats.length > 1) {
      for (let g = 0; g < groups.length; g++) {
        const grp = groups[g];
        const mat = mats[grp.materialIndex];
        const matRole = mat?.name ? classifyNameRole(mat.name) : 'none';
        const effectiveRole = matRole !== 'none' ? matRole : baseRole;
        if (effectiveRole !== 'hair' && effectiveRole !== 'cloth_flow' && effectiveRole !== 'cloth_top') {
          continue;
        }
        const bucket: 'hair' | 'cloth' = effectiveRole === 'hair' ? 'hair' : 'cloth';
        const end = grp.start + grp.count;
        const step = Math.max(1, Math.floor(grp.count / 1200));
        for (let k = grp.start; k < end; k += step) {
          const vIdx = indexAttr ? indexAttr.getX(k) : k;
          if (vIdx >= skinIdxAttr.count) continue;
          const w0 = skinWtAttr.getX(vIdx);
          const w1 = skinWtAttr.getY(vIdx);
          const w2 = skinWtAttr.getZ(vIdx);
          const w3 = skinWtAttr.getW(vIdx);
          if (w0 > 0.2) {
            const b = Math.round(skinIdxAttr.getX(vIdx));
            if (b < skel.bones.length) {
              boneWeightAccum[b] += w0;
              boneRoleCounts[bucket][b] += w0;
            }
          }
          if (w1 > 0.2) {
            const b = Math.round(skinIdxAttr.getY(vIdx));
            if (b < skel.bones.length) {
              boneWeightAccum[b] += w1;
              boneRoleCounts[bucket][b] += w1;
            }
          }
          if (w2 > 0.2) {
            const b = Math.round(skinIdxAttr.getZ(vIdx));
            if (b < skel.bones.length) {
              boneWeightAccum[b] += w2;
              boneRoleCounts[bucket][b] += w2;
            }
          }
          if (w3 > 0.2) {
            const b = Math.round(skinIdxAttr.getW(vIdx));
            if (b < skel.bones.length) {
              boneWeightAccum[b] += w3;
              boneRoleCounts[bucket][b] += w3;
            }
          }
        }
      }
      void getGroupRole;
    } else if (baseRole === 'hair' || baseRole === 'cloth_flow' || baseRole === 'cloth_top') {
      const bucket: 'hair' | 'cloth' = baseRole === 'hair' ? 'hair' : 'cloth';
      const step = Math.max(1, Math.floor(skinIdxAttr.count / 1500));
      for (let vIdx = 0; vIdx < skinIdxAttr.count; vIdx += step) {
        const w0 = skinWtAttr.getX(vIdx);
        const w1 = skinWtAttr.getY(vIdx);
        if (w0 > 0.25) {
          const b = Math.round(skinIdxAttr.getX(vIdx));
          if (b < skel.bones.length) {
            boneWeightAccum[b] += w0;
            boneRoleCounts[bucket][b] += w0;
          }
        }
        if (w1 > 0.25) {
          const b = Math.round(skinIdxAttr.getY(vIdx));
          if (b < skel.bones.length) {
            boneWeightAccum[b] += w1;
            boneRoleCounts[bucket][b] += w1;
          }
        }
      }
    }

    for (let bi = 0; bi < skel.bones.length; bi++) {
      if (boneWeightAccum[bi] < 1.2) continue;
      const rootBone = skel.bones[bi];
      if (!isEligibleSecondaryBone(rootBone)) continue;
      const bKind: 'hair' | 'cloth' =
        boneRoleCounts.hair[bi] >= boneRoleCounts.cloth[bi] ? 'hair' : 'cloth';
      rootBone.traverse((sub) => {
        if (((sub as THREE.Bone).isBone || sub.type === 'Bone') && isEligibleSecondaryBone(sub)) {
          if (!existingOut.has(sub)) {
            existingOut.set(sub, bKind);
          }
        }
      });
    }
  });
}

export function createSoftPhysicsUniforms(): SoftPhysicsUniforms {
  return {
    uPhysTime: { value: 0 },
    uBodyScale: { value: 1 },
    uFloorY: { value: 0 },
    uWindAmp: { value: 1 },
    uWindDir: { value: new THREE.Vector3(1, 0, 0.35).normalize() },
    uHairLagW: { value: new THREE.Vector3() },
    uClothLagW: { value: new THREE.Vector3() },
    uClothFlare: { value: 0 },
    uClothRippleAmp: { value: 0 },
    uBoobDispL: { value: new THREE.Vector3() },
    uBoobDispR: { value: new THREE.Vector3() },
    uButtDisp: { value: new THREE.Vector3() },
    uHeadCenterW: { value: new THREE.Vector3(0, 1.5, 0) },
    uHeadRadius: { value: 0.11 },
    uChestCenterW: { value: new THREE.Vector3(0, 1.2, 0) },
    uChestRadius: { value: 0.15 },
    uPelvisCenterW: { value: new THREE.Vector3(0, 0.9, 0) },
    uPelvisRadius: { value: 0.145 },
    uLThighTopW: { value: new THREE.Vector3(0.1, 0.85, 0) },
    uLThighBotW: { value: new THREE.Vector3(0.1, 0.45, 0) },
    uRThighTopW: { value: new THREE.Vector3(-0.1, 0.85, 0) },
    uRThighBotW: { value: new THREE.Vector3(-0.1, 0.45, 0) },
    uThighRadius: { value: 0.088 },
  };
}

export function createSoftBodySpringState(): SoftBodySpringState {
  return {
    initialized: false,
    prevHeadPosW: new THREE.Vector3(),
    prevChestPosW: new THREE.Vector3(),
    prevPelvisPosW: new THREE.Vector3(),
    prevHeadVelW: new THREE.Vector3(),
    prevChestVelW: new THREE.Vector3(),
    prevPelvisVelW: new THREE.Vector3(),
    prevChestQuat: new THREE.Quaternion(),
    prevPelvisQuat: new THREE.Quaternion(),
    hairLagW: new THREE.Vector3(),
    hairLagVelW: new THREE.Vector3(),
    clothLagW: new THREE.Vector3(),
    clothLagVelW: new THREE.Vector3(),
    clothFlare: 0,
    clothRippleAmp: 0,
    boobDispL: new THREE.Vector3(),
    boobVelL: new THREE.Vector3(),
    boobDispR: new THREE.Vector3(),
    boobVelR: new THREE.Vector3(),
    buttDisp: new THREE.Vector3(),
    buttVel: new THREE.Vector3(),
    prevThrustVal: 0,
  };
}

export function resetSoftBodySpringState(state: SoftBodySpringState): void {
  state.initialized = false;
  state.hairLagW.set(0, 0, 0);
  state.hairLagVelW.set(0, 0, 0);
  state.clothLagW.set(0, 0, 0);
  state.clothLagVelW.set(0, 0, 0);
  state.clothFlare = 0;
  state.clothRippleAmp = 0;
  state.boobDispL.set(0, 0, 0);
  state.boobVelL.set(0, 0, 0);
  state.boobDispR.set(0, 0, 0);
  state.boobVelR.set(0, 0, 0);
  state.buttDisp.set(0, 0, 0);
  state.buttVel.set(0, 0, 0);
  state.prevThrustVal = 0;
}

const SOFT_PHYS_VERTEX_PARS = /* glsl */ `
attribute vec4 aSoftPhys;
uniform float uPhysTime;
uniform float uBodyScale;
uniform float uFloorY;
uniform float uWindAmp;
uniform vec3 uWindDir;
uniform vec3 uHairLagW;
uniform vec3 uClothLagW;
uniform float uClothFlare;
uniform float uClothRippleAmp;
uniform vec3 uBoobDispL;
uniform vec3 uBoobDispR;
uniform vec3 uButtDisp;
uniform vec3 uHeadCenterW;
uniform float uHeadRadius;
uniform vec3 uChestCenterW;
uniform float uChestRadius;
uniform vec3 uPelvisCenterW;
uniform float uPelvisRadius;
uniform vec3 uLThighTopW;
uniform vec3 uLThighBotW;
uniform vec3 uRThighTopW;
uniform vec3 uRThighBotW;
uniform float uThighRadius;

vec3 sanctuaryClosestOnSeg(vec3 p, vec3 a, vec3 b) {
  vec3 ab = b - a;
  float lenSq = dot(ab, ab);
  float t = lenSq > 1e-6 ? clamp(dot(p - a, ab) / lenSq, 0.0, 1.0) : 0.0;
  return a + ab * t;
}
`;

const SOFT_PHYS_VERTEX_BODY = /* glsl */ `
float _spHair = aSoftPhys.x;
float _spCloth = aSoftPhys.y;
float _spBoobSigned = aSoftPhys.z;
float _spBoob = abs(_spBoobSigned);
float _spButt = aSoftPhys.w;

if (_spHair > 0.005 || _spCloth > 0.005 || _spBoob > 0.005 || _spButt > 0.005) {
  vec3 _wpOrig = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vec3 _wpNew = _wpOrig;

  // 1) Hair Mesh Real-World Sway, Inertia, Air Ripple & Head/Torso Draping
  if (_spHair > 0.005) {
    float _hPhase = _wpOrig.y * 14.0 + _wpOrig.x * 8.0 + _wpOrig.z * 8.0;
    float _hFlutter = sin(uPhysTime * 3.1 + _hPhase) * 0.0075 + cos(uPhysTime * 1.9 + _hPhase * 0.65) * 0.0045;
    vec3 _hWave = uWindDir * (_hFlutter * uWindAmp);
    vec3 _hOffset = (uHairLagW + _hWave) * _spHair;
    _wpNew += _hOffset;

    // Push outward from head skull & upper chest so flowing hair never slices inside face/shoulders
    vec3 _fromHead = _wpNew - uHeadCenterW;
    float _headD = length(_fromHead);
    if (_headD > 1e-4 && _headD < uHeadRadius) {
      _wpNew = uHeadCenterW + (_fromHead / _headD) * mix(_headD, uHeadRadius, clamp(_spHair * 1.4, 0.0, 1.0));
    }
    vec3 _fromChestH = _wpNew - uChestCenterW;
    float _chestDH = length(_fromChestH);
    if (_chestDH > 1e-4 && _chestDH < uChestRadius * 0.94) {
      _wpNew = uChestCenterW + (_fromChestH / _chestDH) * mix(_chestDH, uChestRadius * 0.94, clamp(_spHair * 1.2, 0.0, 1.0));
    }

    // Floor contact flare so long hair drapes horizontally over floor/bed
    float _floorH = uFloorY + 0.016 * uBodyScale;
    if (_wpNew.y < _floorH) {
      float _pen = _floorH - _wpNew.y;
      _wpNew.y = _floorH;
      vec3 _fanH = vec3(_wpNew.x - uHeadCenterW.x, 0.0, _wpNew.z - uHeadCenterW.z);
      float _fanLen = length(_fanH);
      if (_fanLen > 1e-4) {
        _wpNew += (_fanH / _fanLen) * min(0.16 * uBodyScale, _pen * 0.65);
      }
    }
  }

  // 2) Cloth / Skirt / Dress / Cape / Ribbon Real-World Flow, Ripple, Thigh & Floor Draping
  if (_spCloth > 0.005) {
    vec3 _radXZ = vec3(_wpOrig.x - uPelvisCenterW.x, 0.0, _wpOrig.z - uPelvisCenterW.z);
    float _radLen = length(_radXZ);
    vec3 _radDir = _radLen > 1e-4 ? (_radXZ / _radLen) : vec3(0.0, 0.0, 1.0);
    float _ang = atan(_radDir.z, _radDir.x);
    float _cPhase = _wpOrig.y * 12.0 - uPhysTime * 3.4 + _ang * 3.0;
    float _ripple = (sin(_cPhase) * 0.0055 + cos(_cPhase * 1.6 + 1.1) * 0.003) * (1.0 + uClothRippleAmp * 1.8);
    vec3 _clothOffset = (uClothLagW + _radDir * (uClothFlare + _ripple) + uWindDir * (_ripple * 0.45)) * _spCloth;
    _wpNew += _clothOffset;

    // Collide flowing skirts/dresses cleanly outside pelvis & thighs
    vec3 _fromPelv = _wpNew - uPelvisCenterW;
    float _pelvD = length(_fromPelv);
    if (_pelvD > 1e-4 && _pelvD < uPelvisRadius) {
      _wpNew = uPelvisCenterW + (_fromPelv / _pelvD) * mix(_pelvD, uPelvisRadius, clamp(_spCloth * 1.5, 0.0, 1.0));
    }
    vec3 _clL = sanctuaryClosestOnSeg(_wpNew, uLThighTopW, uLThighBotW);
    vec3 _fromTL = _wpNew - _clL;
    float _dTL = length(_fromTL);
    if (_dTL > 1e-4 && _dTL < uThighRadius) {
      _wpNew = _clL + (_fromTL / _dTL) * mix(_dTL, uThighRadius, clamp(_spCloth * 1.6, 0.0, 1.0));
    }
    vec3 _clR = sanctuaryClosestOnSeg(_wpNew, uRThighTopW, uRThighBotW);
    vec3 _fromTR = _wpNew - _clR;
    float _dTR = length(_fromTR);
    if (_dTR > 1e-4 && _dTR < uThighRadius) {
      _wpNew = _clR + (_fromTR / _dTR) * mix(_dTR, uThighRadius, clamp(_spCloth * 1.6, 0.0, 1.0));
    }

    // Floor contact flare so dresses/capes spread smoothly across ground
    float _floorC = uFloorY + 0.015 * uBodyScale;
    if (_wpNew.y < _floorC) {
      float _penC = _floorC - _wpNew.y;
      _wpNew.y = _floorC;
      _wpNew += _radDir * min(0.22 * uBodyScale, _penC * 0.72);
    }
  }

  // 3) Soft-Body Breast & Glute Jiggle Physics (Synchronized across Skin + Bra/Top/Panties)
  if (_spBoob > 0.005) {
    float _sideMix = smoothstep(-0.12, 0.12, _spBoobSigned);
    vec3 _bDisp = mix(uBoobDispL, uBoobDispR, _sideMix);
    _wpNew += _bDisp * _spBoob;
  }
  if (_spButt > 0.005) {
    _wpNew += uButtDisp * _spButt;
  }

  // Convert world displacement cleanly back to post-skinning object space without inverse()
  vec3 _dw = _wpNew - _wpOrig;
  vec3 _m0 = modelMatrix[0].xyz;
  vec3 _m1 = modelMatrix[1].xyz;
  vec3 _m2 = modelMatrix[2].xyz;
  transformed += vec3(
    dot(_dw, _m0) / max(1e-6, dot(_m0, _m0)),
    dot(_dw, _m1) / max(1e-6, dot(_m1, _m1)),
    dot(_dw, _m2) / max(1e-6, dot(_m2, _m2))
  );
}
`;

export function attachSoftPhysicsToMaterial(
  mat: THREE.Material,
  uniforms: SoftPhysicsUniforms
): void {
  if (!mat || mat.userData.__softPhysAttached) return;
  mat.userData.__softPhysAttached = true;

  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey = mat.customProgramCacheKey;

  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') {
      prevCompile.call(mat, shader, renderer);
    }

    // Assign live uniform boxes directly so CPU updates reflect immediately without recompilation
    const uRecord = uniforms as unknown as Record<string, THREE.IUniform>;
    for (const key in uRecord) {
      shader.uniforms[key] = uRecord[key];
    }

    if (
      shader.vertexShader.includes('aSoftPhys') ||
      !shader.vertexShader.includes('#include <project_vertex>')
    ) {
      return;
    }

    if (shader.vertexShader.includes('#include <common>')) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>\n${SOFT_PHYS_VERTEX_PARS}`
      );
    } else {
      shader.vertexShader = `${SOFT_PHYS_VERTEX_PARS}\n${shader.vertexShader}`;
    }

    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `${SOFT_PHYS_VERTEX_BODY}\n#include <project_vertex>`
    );
  };

  mat.customProgramCacheKey = () => {
    const baseKey = typeof prevCacheKey === 'function' ? prevCacheKey.call(mat) : '';
    return `${baseKey}|sanctuary_softphys_v1`;
  };
  mat.needsUpdate = true;
}

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

const smoothBell = (x: number, low: number, high: number, peak: number): number => {
  if (x <= low || x >= high) return 0;
  if (x < peak) return smoothstep(low, peak, x);
  return 1 - smoothstep(peak, high, x);
};

/**
 * Inspects every mesh & multi-material geometry group in visualRoot, checks toggle names/categories,
 * skips vertices already controlled by real secondary bones, and bakes per-vertex soft-body weights
 * (`aSoftPhys`: x=hair, y=cloth, z=signedBoob, w=butt) while attaching vertex shaders to all materials.
 */
export function bakeAvatarSoftPhysics(
  visualRoot: THREE.Group,
  meshRoleMap: Map<THREE.Mesh, MeshPhysicsRole>,
  mapped: MappedStructuralBones,
  activeSpringBones: Set<THREE.Object3D>,
  vrm: VRM | null,
  avatarForward: THREE.Vector3,
  avatarRight: THREE.Vector3,
  rHead: THREE.Vector3,
  rTorso: THREE.Vector3,
  rPelvis: THREE.Vector3
): SoftPhysicsUniforms {
  let uniforms = visualRoot.userData.__softPhysUniforms as
    | SoftPhysicsUniforms
    | undefined;
  if (!uniforms) {
    uniforms = createSoftPhysicsUniforms();
    visualRoot.userData.__softPhysUniforms = uniforms;
  }

  visualRoot.userData.__attachSoftPhysics = (m: THREE.Material) => {
    attachSoftPhysicsToMaterial(m, uniforms!);
  };

  // Add VRM's native spring bones into activeSpringBones so we never double-deform bone-driven hair strands
  const vrmMgr = vrm?.springBoneManager as
    | { joints?: Set<{ bone?: THREE.Object3D }> }
    | undefined;
  if (vrmMgr?.joints) {
    vrmMgr.joints.forEach((j) => {
      if (j.bone) activeSpringBones.add(j.bone);
    });
  }

  const armAndHeadBones = new Set<THREE.Object3D>();
  [
    mapped.head,
    mapped.leftEye,
    mapped.rightEye,
    mapped.leftUpperArm,
    mapped.leftLowerArm,
    mapped.leftHand,
    mapped.rightUpperArm,
    mapped.rightLowerArm,
    mapped.rightHand,
  ].forEach((b) => {
    if (b) {
      b.traverse((sub) => armAndHeadBones.add(sub));
    }
  });

  const forearmAndHandBones = new Set<THREE.Object3D>();
  [
    mapped.leftLowerArm,
    mapped.leftHand,
    mapped.rightLowerArm,
    mapped.rightHand,
  ].forEach((b) => {
    if (b) {
      b.traverse((sub) => forearmAndHandBones.add(sub));
    }
  });

  visualRoot.updateMatrixWorld(true);

  const torsoH = Math.max(0.24, rHead.y - rPelvis.y);
  const hs = Math.max(0.55, Math.min(1.65, torsoH / 0.6));
  const vWorld = new THREE.Vector3();

  const alreadyBaked = Boolean(visualRoot.userData.__softPhysBaked);

  meshRoleMap.forEach((baseRole, mesh) => {
    const geom = mesh.geometry;
    const posAttr = geom?.getAttribute('position');
    if (!geom || !posAttr || posAttr.count === 0) return;

    const attachMatList = (mOrList: THREE.Material | THREE.Material[] | undefined) => {
      if (!mOrList) return;
      const list = Array.isArray(mOrList) ? mOrList : [mOrList];
      for (let m = 0; m < list.length; m++) {
        if (list[m]) attachSoftPhysicsToMaterial(list[m], uniforms!);
      }
    };

    if (alreadyBaked && geom.getAttribute('aSoftPhys')) {
      attachMatList(mesh.material);
      attachMatList(mesh.userData.__origMaterial as THREE.Material | THREE.Material[] | undefined);
      attachMatList(mesh.userData.__celMaterial as THREE.Material | THREE.Material[] | undefined);
      return;
    }

    const count = posAttr.count;
    const data = new Float32Array(count * 4);

    if (mesh instanceof THREE.SkinnedMesh && mesh.skeleton) {
      mesh.skeleton.update();
    }

    const skinned = mesh instanceof THREE.SkinnedMesh ? mesh : null;
    const skinIdxAttr = skinned ? geom.getAttribute('skinIndex') : null;
    const skinWtAttr = skinned ? geom.getAttribute('skinWeight') : null;
    const skelBones = skinned?.skeleton?.bones ?? null;

    // Precompute material-group per-vertex role so single-mesh avatars separate Hair/Skirt/Skin accurately!
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const groups = geom.groups && geom.groups.length > 0 ? geom.groups : null;
    const indexAttr = geom.getIndex();
    const vertexRoles = new Array<MeshPhysicsRole>(count).fill(baseRole);

    if (groups && mats.length > 1) {
      for (let g = 0; g < groups.length; g++) {
        const grp = groups[g];
        const mat = mats[grp.materialIndex ?? 0];
        const matRole = mat?.name ? classifyNameRole(mat.name) : 'none';
        const effective = matRole !== 'none' ? matRole : baseRole;
        const end = grp.start + grp.count;
        for (let k = grp.start; k < end; k++) {
          const vIdx = indexAttr ? indexAttr.getX(k) : k;
          if (vIdx < count) {
            vertexRoles[vIdx] = effective;
          }
        }
      }
    }

    // Track cloth Y bounds per role bucket across this mesh for accurate collar/waist anchoring
    let clothMinY = Infinity;
    let clothMaxY = -Infinity;
    const worldCoords = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      mesh.getVertexPosition(i, vWorld);
      vWorld.applyMatrix4(mesh.matrixWorld);
      worldCoords[i * 3] = vWorld.x;
      worldCoords[i * 3 + 1] = vWorld.y;
      worldCoords[i * 3 + 2] = vWorld.z;

      const vr = vertexRoles[i];
      if (vr === 'cloth_flow' || vr === 'cloth_top') {
        if (vWorld.y < clothMinY) clothMinY = vWorld.y;
        if (vWorld.y > clothMaxY) clothMaxY = vWorld.y;
      }
    }

    const isSkirtLikeCloth = clothMaxY <= rTorso.y + 0.06 * hs;
    const clothAnchorY = isSkirtLikeCloth
      ? Math.min(clothMaxY, rPelvis.y + 0.14 * hs)
      : clothMaxY - 0.04 * hs;
    const clothSpanY = Math.max(0.1, clothAnchorY - clothMinY);

    for (let i = 0; i < count; i++) {
      const role = vertexRoles[i];
      if (role === 'none') continue;

      const vx = worldCoords[i * 3];
      const vy = worldCoords[i * 3 + 1];
      const vz = worldCoords[i * 3 + 2];

      let springBoneCoverage = 0;
      let armHeadWeight = 0;
      let forearmWeight = 0;

      if (skelBones && skinIdxAttr && skinWtAttr) {
        const idx4 = [
          Math.round(skinIdxAttr.getX(i)),
          Math.round(skinIdxAttr.getY(i)),
          Math.round(skinIdxAttr.getZ(i)),
          Math.round(skinIdxAttr.getW(i)),
        ];
        const wt4 = [
          skinWtAttr.getX(i),
          skinWtAttr.getY(i),
          skinWtAttr.getZ(i),
          skinWtAttr.getW(i),
        ];
        for (let slot = 0; slot < 4; slot++) {
          const w = wt4[slot];
          if (w <= 0.01) continue;
          const b = skelBones[idx4[slot]];
          if (!b) continue;
          if (activeSpringBones.has(b)) springBoneCoverage += w;
          if (armAndHeadBones.has(b)) armHeadWeight += w;
          if (forearmAndHandBones.has(b)) forearmWeight += w;
        }
      }

      // Fade shader displacement where real bone springs already drive the vertex
      const boneAtten = Math.max(0.18, 1 - Math.min(1, springBoneCoverage) * 0.82);

      let wHair = 0;
      let wCloth = 0;
      let wBoobSigned = 0;
      let wButt = 0;

      const dxHead = vx - rHead.x;
      const dzHead = vz - rHead.z;
      const relFwdHead = dxHead * avatarForward.x + dzHead * avatarForward.z;

      if (role === 'hair') {
        const crownY = rHead.y + 0.11 * hs;
        const dropBelowCrown = Math.max(0, crownY - vy);
        const horizHead = Math.hypot(dxHead, dzHead);
        const rawHang = smoothstep(0.055 * hs, 0.34 * hs, dropBelowCrown + horizHead * 0.45);
        // Bangs in front of forehead/eyes stay gentler so they don't clip eyes
        const bangMod = relFwdHead > 0.055 * hs && vy > rHead.y - 0.04 * hs ? 0.38 : 1.0;
        wHair = Math.min(1, rawHang * bangMod * boneAtten);
      } else if (role === 'cloth_flow') {
        const downFrac = Math.max(0, clothAnchorY - vy) / clothSpanY;
        const horizPelv = Math.hypot(vx - rPelvis.x, vz - rPelvis.z);
        const radialBoost = smoothstep(0.14 * hs, 0.36 * hs, horizPelv) * 0.35;
        const startGate = isSkirtLikeCloth
          ? smoothstep(0.08, 0.72, downFrac)
          : smoothstep(0.18, 0.85, downFrac);
        wCloth = Math.min(1, (startGate * 0.92 + radialBoost) * boneAtten);
      } else if (role === 'cloth_top') {
        const downFrac = Math.max(0, clothAnchorY - vy) / clothSpanY;
        // Tops/jackets hold tightly at shoulders and flutter at bottom hem
        wCloth = Math.min(0.48, smoothstep(0.55, 1.0, downFrac) * 0.48 * boneAtten);
      } else if (role === 'cloth_fitted') {
        wCloth = 0.05 * boneAtten;
      }

      // Soft-body Breast & Glute weights on Skin Body + Chest/Hip Garments (for synced no-clip bounce!)
      if (
        role === 'body' ||
        role === 'cloth_fitted' ||
        role === 'cloth_top' ||
        role === 'cloth_flow'
      ) {
        const yRel = (vy - rPelvis.y) / torsoH;
        const tTorso = Math.max(0, Math.min(1, yRel / 0.55));
        const centerX = THREE.MathUtils.lerp(rPelvis.x, rTorso.x, tTorso);
        const centerZ = THREE.MathUtils.lerp(rPelvis.z, rTorso.z, tTorso);
        const dx = vx - centerX;
        const dz = vz - centerZ;
        const fwd = dx * avatarForward.x + dz * avatarForward.z;
        const side = dx * avatarRight.x + dz * avatarRight.z;

        // 1) Breasts (anterior ribcage/chest, excluding arms/head)
        if (armHeadWeight < 0.32 && yRel > 0.32 && yRel < 0.80) {
          const yBell = smoothBell(yRel, 0.32, 0.80, 0.54);
          const fwdF = smoothstep(0.052 * hs, 0.13 * hs, fwd);
          const sideF = 1 - smoothstep(0.085 * hs, 0.185 * hs, Math.abs(side));
          const mag = Math.min(1, yBell * fwdF * sideF * boneAtten);
          if (mag > 0.005) {
            const sideSign = THREE.MathUtils.clamp(side / (0.042 * hs), -1, 1);
            // Tiny bias away from exact 0 so signed weight remains clear across sternum
            const signed = Math.abs(sideSign) < 0.05 ? (side >= 0 ? 0.05 : -0.05) : sideSign;
            wBoobSigned = mag * signed;
          }
        }

        // 2) Glutes / Butt (posterior hips/pelvis, excluding arms/hands)
        if (forearmWeight < 0.25 && armHeadWeight < 0.35 && yRel > -0.26 && yRel < 0.18) {
          const yBell = smoothBell(yRel, -0.26, 0.18, -0.06);
          const backF = smoothstep(0.042 * hs, 0.115 * hs, -fwd);
          const sideF = 1 - smoothstep(0.09 * hs, 0.195 * hs, Math.abs(side));
          wButt = Math.min(1, yBell * backF * sideF * boneAtten);
        }
      }

      const o = i * 4;
      data[o] = wHair;
      data[o + 1] = wCloth;
      data[o + 2] = wBoobSigned;
      data[o + 3] = wButt;
    }

    geom.setAttribute('aSoftPhys', new THREE.BufferAttribute(data, 4));

    attachMatList(mesh.material);
    attachMatList(mesh.userData.__origMaterial as THREE.Material | THREE.Material[] | undefined);
    attachMatList(mesh.userData.__celMaterial as THREE.Material | THREE.Material[] | undefined);
  });

  // Also ensure any remaining meshes (eyes/shoes/etc.) inside visualRoot have a zeroed aSoftPhys attribute
  // so WebGL never falls back to default (0,0,0,1) on shared materials!
  visualRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh || obj instanceof THREE.SkinnedMesh)) return;
    if (/^(?:__proxy|shadowplane)/i.test(obj.name)) return;
    const geom = obj.geometry;
    if (!geom) return;
    const pos = geom.getAttribute('position');
    if (pos && !geom.getAttribute('aSoftPhys')) {
      geom.setAttribute('aSoftPhys', new THREE.BufferAttribute(new Float32Array(pos.count * 4), 4));
    }
  });

  visualRoot.userData.__softPhysBaked = true;
  return uniforms;
}

const _sbHeadPos = new THREE.Vector3();
const _sbChestPos = new THREE.Vector3();
const _sbPelvisPos = new THREE.Vector3();
const _sbHeadVel = new THREE.Vector3();
const _sbChestVel = new THREE.Vector3();
const _sbPelvisVel = new THREE.Vector3();
const _sbHeadAcc = new THREE.Vector3();
const _sbChestAcc = new THREE.Vector3();
const _sbPelvisAcc = new THREE.Vector3();
const _sbChestQ = new THREE.Quaternion();
const _sbPelvisQ = new THREE.Quaternion();
const _sbDeltaQ = new THREE.Quaternion();
const _sbDownBody = new THREE.Vector3();
const _sbGravSag = new THREE.Vector3();
const _sbChestFwd = new THREE.Vector3();
const _sbChestRight = new THREE.Vector3();
const _sbForce = new THREE.Vector3();
const _sbHairExt = new THREE.Vector3();
const _sbClothExt = new THREE.Vector3();
const _sbBoobExtL = new THREE.Vector3();
const _sbBoobExtR = new THREE.Vector3();
const _sbButtExt = new THREE.Vector3();

function integrateSpring3(
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  extForce: THREE.Vector3,
  stiffness: number,
  damping: number,
  maxExcursion: number,
  subDt: number
): void {
  _sbForce
    .copy(pos)
    .multiplyScalar(-stiffness)
    .addScaledVector(vel, -damping)
    .add(extForce);
  vel.addScaledVector(_sbForce, subDt);
  pos.addScaledVector(vel, subDt);

  const lenSq = pos.lengthSq();
  if (lenSq > maxExcursion * maxExcursion) {
    const len = Math.sqrt(lenSq);
    pos.multiplyScalar(maxExcursion / len);
    // Damp outward radial velocity cleanly on soft limit
    const vDot = vel.dot(pos) / maxExcursion;
    if (vDot > 0) {
      vel.addScaledVector(pos, (-vDot * 0.65) / maxExcursion);
    }
  }
}

export function stepSoftBodyPhysics(
  state: SoftBodySpringState,
  uniforms: SoftPhysicsUniforms,
  headPosW: THREE.Vector3,
  chestPosW: THREE.Vector3,
  pelvisPosW: THREE.Vector3,
  chestQuatW: THREE.Quaternion,
  pelvisQuatW: THREE.Quaternion,
  lThighTopW: THREE.Vector3,
  lThighBotW: THREE.Vector3,
  rThighTopW: THREE.Vector3,
  rThighBotW: THREE.Vector3,
  avatarForward: THREE.Vector3,
  avatarRight: THREE.Vector3,
  bodyScale: number,
  floorY: number,
  thrustEnabled: boolean,
  thrustPhase: number,
  thrustSpeed: number,
  delta: number,
  elapsed: number
): void {
  uniforms.uPhysTime.value = elapsed;
  uniforms.uBodyScale.value = bodyScale;
  uniforms.uFloorY.value = floorY;
  uniforms.uHeadCenterW.value.copy(headPosW);
  uniforms.uHeadRadius.value = 0.112 * bodyScale;
  uniforms.uChestCenterW.value.copy(chestPosW);
  uniforms.uChestRadius.value = 0.148 * bodyScale;
  uniforms.uPelvisCenterW.value.copy(pelvisPosW);
  uniforms.uPelvisRadius.value = 0.142 * bodyScale;
  uniforms.uLThighTopW.value.copy(lThighTopW);
  uniforms.uLThighBotW.value.copy(lThighBotW);
  uniforms.uRThighTopW.value.copy(rThighTopW);
  uniforms.uRThighBotW.value.copy(rThighBotW);
  uniforms.uThighRadius.value = 0.088 * bodyScale;

  if (!state.initialized || delta <= 0.0001) {
    state.initialized = true;
    state.prevHeadPosW.copy(headPosW);
    state.prevChestPosW.copy(chestPosW);
    state.prevPelvisPosW.copy(pelvisPosW);
    state.prevHeadVelW.set(0, 0, 0);
    state.prevChestVelW.set(0, 0, 0);
    state.prevPelvisVelW.set(0, 0, 0);
    state.prevChestQuat.copy(chestQuatW);
    state.prevPelvisQuat.copy(pelvisQuatW);
    return;
  }

  const dt = Math.min(delta, 0.045);
  const invDt = 1 / Math.max(0.004, dt);

  _sbHeadPos.copy(headPosW);
  _sbChestPos.copy(chestPosW);
  _sbPelvisPos.copy(pelvisPosW);

  _sbHeadVel.subVectors(_sbHeadPos, state.prevHeadPosW).multiplyScalar(invDt);
  _sbChestVel.subVectors(_sbChestPos, state.prevChestPosW).multiplyScalar(invDt);
  _sbPelvisVel.subVectors(_sbPelvisPos, state.prevPelvisPosW).multiplyScalar(invDt);

  _sbHeadAcc.subVectors(_sbHeadVel, state.prevHeadVelW).multiplyScalar(invDt);
  _sbChestAcc.subVectors(_sbChestVel, state.prevChestVelW).multiplyScalar(invDt);
  _sbPelvisAcc.subVectors(_sbPelvisVel, state.prevPelvisVelW).multiplyScalar(invDt);

  // Clamp spikes from teleporting / resetting / spawning so meshes never snap wildly
  if (_sbHeadAcc.lengthSq() > 900) _sbHeadAcc.set(0, 0, 0);
  if (_sbChestAcc.lengthSq() > 900) _sbChestAcc.set(0, 0, 0);
  if (_sbPelvisAcc.lengthSq() > 900) _sbPelvisAcc.set(0, 0, 0);

  // Measure torso yaw angular turn rate for rotational breast whip & centrifugal skirt flare
  _sbChestQ.copy(chestQuatW);
  _sbPelvisQ.copy(pelvisQuatW);
  _sbDeltaQ.copy(state.prevChestQuat).invert().multiply(_sbChestQ);
  const chestTurnRateY = THREE.MathUtils.clamp(2 * Math.asin(THREE.MathUtils.clamp(_sbDeltaQ.y, -0.5, 0.5)) * invDt, -14, 14);
  _sbDeltaQ.copy(state.prevPelvisQuat).invert().multiply(_sbPelvisQ);
  const pelvisTurnRateY = THREE.MathUtils.clamp(2 * Math.asin(THREE.MathUtils.clamp(_sbDeltaQ.y, -0.5, 0.5)) * invDt, -14, 14);

  // Save frame kinematics
  state.prevHeadPosW.copy(_sbHeadPos);
  state.prevChestPosW.copy(_sbChestPos);
  state.prevPelvisPosW.copy(_sbPelvisPos);
  state.prevHeadVelW.copy(_sbHeadVel);
  state.prevChestVelW.copy(_sbChestVel);
  state.prevPelvisVelW.copy(_sbPelvisVel);
  state.prevChestQuat.copy(_sbChestQ);
  state.prevPelvisQuat.copy(_sbPelvisQ);

  // World-space anatomical axes of chest
  _sbChestFwd.copy(avatarForward).applyQuaternion(_sbChestQ).normalize();
  _sbChestRight.copy(avatarRight).applyQuaternion(_sbChestQ).normalize();
  _sbDownBody.set(0, -1, 0).applyQuaternion(_sbPelvisQ).normalize();

  // Gravity sag delta: zero when standing upright, pulls down toward real-world floor when bent forward/sideways/lying!
  _sbGravSag.set(0, -1, 0).sub(_sbDownBody);

  // Thrusting physical acceleration impulse
  let thrustImpulse = 0;
  if (thrustEnabled) {
    const wave = Math.sin(thrustPhase);
    // Sharp snap at forward peak of thrust stroke gives realistic chest & glute jiggle
    const strokeSnap = Math.cos(thrustPhase) * thrustSpeed;
    thrustImpulse = strokeSnap * 2.4 + Math.max(0, wave) * 1.1;
    state.prevThrustVal = wave;
  } else {
    state.prevThrustVal = 0;
  }

  // Gentle organic ambient wind vector scaled up slightly by actual body speed
  const moveSpeed = Math.min(3.5, _sbPelvisVel.length());
  uniforms.uWindAmp.value = 0.65 + moveSpeed * 0.55;
  uniforms.uWindDir.value
    .set(
      Math.sin(elapsed * 0.43) * 0.85 - _sbPelvisVel.x * 0.65,
      0.08 + Math.max(0, -_sbPelvisVel.y) * 0.4,
      Math.cos(elapsed * 0.37) * 0.85 - _sbPelvisVel.z * 0.65
    )
    .normalize();

  const targetFlare = THREE.MathUtils.clamp(
    (Math.abs(pelvisTurnRateY) * 0.012 + Math.max(0, -_sbPelvisVel.y) * 0.032) * bodyScale,
    0,
    0.11 * bodyScale
  );
  state.clothFlare = THREE.MathUtils.damp(state.clothFlare, targetFlare, 7, dt);
  state.clothRippleAmp = THREE.MathUtils.damp(
    state.clothRippleAmp,
    Math.min(1, moveSpeed * 0.45 + Math.abs(pelvisTurnRateY) * 0.08),
    6,
    dt
  );

  const subSteps = 3;
  const subDt = dt / subSteps;

  // Hair external force: inertial lag behind head velocity/accel + downward gravity drape
  _sbHairExt
    .copy(_sbHeadAcc)
    .multiplyScalar(-0.045)
    .addScaledVector(_sbHeadVel, -0.35)
    .addScaledVector(_sbGravSag, 4.2);

  // Cloth external force: lag behind pelvis/chest motion + real gravity drape
  _sbClothExt
    .copy(_sbPelvisAcc)
    .multiplyScalar(-0.055)
    .addScaledVector(_sbPelvisVel, -0.42)
    .addScaledVector(_sbGravSag, 4.8);

  // Breast forces (Left & Right independent inertia + rotational chest whip + thrust + gravity sag)
  _sbBoobExtL
    .copy(_sbChestAcc)
    .multiplyScalar(-0.048)
    .addScaledVector(_sbChestFwd, chestTurnRateY * 0.14 - thrustImpulse)
    .addScaledVector(_sbChestRight, -Math.abs(chestTurnRateY) * 0.04)
    .addScaledVector(_sbGravSag, 2.2)
    .addScaledVector(THREE.Object3D.DEFAULT_UP, -0.55 - thrustImpulse * 0.35);

  _sbBoobExtR
    .copy(_sbChestAcc)
    .multiplyScalar(-0.048)
    .addScaledVector(_sbChestFwd, -chestTurnRateY * 0.14 - thrustImpulse)
    .addScaledVector(_sbChestRight, Math.abs(chestTurnRateY) * 0.04)
    .addScaledVector(_sbGravSag, 2.2)
    .addScaledVector(THREE.Object3D.DEFAULT_UP, -0.55 - thrustImpulse * 0.35);

  // Glute force
  _sbButtExt
    .copy(_sbPelvisAcc)
    .multiplyScalar(-0.042)
    .addScaledVector(_sbChestFwd, thrustImpulse * 1.15)
    .addScaledVector(_sbGravSag, 1.8)
    .addScaledVector(THREE.Object3D.DEFAULT_UP, -0.35);

  for (let s = 0; s < subSteps; s++) {
    integrateSpring3(
      state.hairLagW,
      state.hairLagVelW,
      _sbHairExt,
      58,
      5.4,
      0.14 * bodyScale,
      subDt
    );
    integrateSpring3(
      state.clothLagW,
      state.clothLagVelW,
      _sbClothExt,
      64,
      5.8,
      0.16 * bodyScale,
      subDt
    );
    integrateSpring3(
      state.boobDispL,
      state.boobVelL,
      _sbBoobExtL,
      190,
      10.8,
      0.032 * bodyScale,
      subDt
    );
    integrateSpring3(
      state.boobDispR,
      state.boobVelR,
      _sbBoobExtR,
      190,
      10.8,
      0.032 * bodyScale,
      subDt
    );
    integrateSpring3(
      state.buttDisp,
      state.buttVel,
      _sbButtExt,
      220,
      12.4,
      0.026 * bodyScale,
      subDt
    );
  }

  uniforms.uHairLagW.value.copy(state.hairLagW);
  uniforms.uClothLagW.value.copy(state.clothLagW);
  uniforms.uClothFlare.value = state.clothFlare;
  uniforms.uClothRippleAmp.value = state.clothRippleAmp;
  uniforms.uBoobDispL.value.copy(state.boobDispL);
  uniforms.uBoobDispR.value.copy(state.boobDispR);
  uniforms.uButtDisp.value.copy(state.buttDisp);
}
