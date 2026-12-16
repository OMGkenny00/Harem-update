import { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';
import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import {
  CharacterPhysicsMode,
  GrabBehavior,
  ModelToggleItem,
  RoomTheme,
} from '../types/sanctuary';
import {
  BlendshapeBinding,
  LoadedAvatarAsset,
  releasePooledAvatarAsset,
} from './modelStorage';
import { createContactShadowTexture } from './proceduralTextures';
import {
  bakeAvatarSoftPhysics,
  buildMeshRoleMap,
  createSoftBodySpringState,
  discoverExtraSkinPhysicsBones,
  MeshPhysicsRole,
  SoftBodySpringState,
  SoftPhysicsUniforms,
  stepSoftBodyPhysics,
} from './softBodyPhysics';

export const COLLISION_GROUP_ENV = 1;
const PART_GROUP_BIT: Record<RagdollPartKey, number> = {
  pelvis: 1 << 1,
  torso: 1 << 2,
  head: 1 << 3,
  leftUpperArm: 1 << 4,
  leftLowerArm: 1 << 5,
  rightUpperArm: 1 << 6,
  rightLowerArm: 1 << 7,
  leftThigh: 1 << 8,
  leftShin: 1 << 9,
  rightThigh: 1 << 10,
  rightShin: 1 << 11,
};
export const COLLISION_GROUP_RAGDOLL =
  (1 << 1) |
  (1 << 2) |
  (1 << 3) |
  (1 << 4) |
  (1 << 5) |
  (1 << 6) |
  (1 << 7) |
  (1 << 8) |
  (1 << 9) |
  (1 << 10) |
  (1 << 11);

// Every ragdoll part collides with ENV and all non-adjacent parts (and other characters), skipping directly-jointed neighbors
const PART_COLLISION_MASK: Record<RagdollPartKey, number> = {
  pelvis:
    COLLISION_GROUP_ENV |
    (COLLISION_GROUP_RAGDOLL &
      ~(PART_GROUP_BIT.torso | PART_GROUP_BIT.leftThigh | PART_GROUP_BIT.rightThigh)),
  torso:
    COLLISION_GROUP_ENV |
    (COLLISION_GROUP_RAGDOLL &
      ~(
        PART_GROUP_BIT.pelvis |
        PART_GROUP_BIT.head |
        PART_GROUP_BIT.leftUpperArm |
        PART_GROUP_BIT.rightUpperArm
      )),
  head: COLLISION_GROUP_ENV | (COLLISION_GROUP_RAGDOLL & ~PART_GROUP_BIT.torso),
  leftUpperArm:
    COLLISION_GROUP_ENV |
    (COLLISION_GROUP_RAGDOLL & ~(PART_GROUP_BIT.torso | PART_GROUP_BIT.leftLowerArm)),
  leftLowerArm:
    COLLISION_GROUP_ENV | (COLLISION_GROUP_RAGDOLL & ~PART_GROUP_BIT.leftUpperArm),
  rightUpperArm:
    COLLISION_GROUP_ENV |
    (COLLISION_GROUP_RAGDOLL & ~(PART_GROUP_BIT.torso | PART_GROUP_BIT.rightLowerArm)),
  rightLowerArm:
    COLLISION_GROUP_ENV | (COLLISION_GROUP_RAGDOLL & ~PART_GROUP_BIT.rightUpperArm),
  leftThigh:
    COLLISION_GROUP_ENV |
    (COLLISION_GROUP_RAGDOLL & ~(PART_GROUP_BIT.pelvis | PART_GROUP_BIT.leftShin)),
  leftShin:
    COLLISION_GROUP_ENV | (COLLISION_GROUP_RAGDOLL & ~PART_GROUP_BIT.leftThigh),
  rightThigh:
    COLLISION_GROUP_ENV |
    (COLLISION_GROUP_RAGDOLL & ~(PART_GROUP_BIT.pelvis | PART_GROUP_BIT.rightShin)),
  rightShin:
    COLLISION_GROUP_ENV | (COLLISION_GROUP_RAGDOLL & ~PART_GROUP_BIT.rightThigh),
};

export type GrabPartKey = RagdollPartKey | 'moveRing';

export type RagdollPartKey =
  | 'pelvis'
  | 'torso'
  | 'head'
  | 'leftUpperArm'
  | 'leftLowerArm'
  | 'rightUpperArm'
  | 'rightLowerArm'
  | 'leftThigh'
  | 'leftShin'
  | 'rightThigh'
  | 'rightShin';

const ALL_PART_KEYS: RagdollPartKey[] = [
  'pelvis',
  'torso',
  'head',
  'leftUpperArm',
  'leftLowerArm',
  'rightUpperArm',
  'rightLowerArm',
  'leftThigh',
  'leftShin',
  'rightThigh',
  'rightShin',
];

interface MappedBones {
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

export type SecondaryClothKind = 'boob' | 'ass' | 'hair' | 'cloth';

export interface SecondaryClothBone {
  bone: THREE.Object3D;
  restLocalQuat: THREE.Quaternion;
  localHangDir: THREE.Vector3;
  tipPosW: THREE.Vector3;
  tipVelW: THREE.Vector3;
  boneLen: number;
  stiffness: number;
  damping: number;
  maxAngle: number;
  gravityScale: number;
  kind: SecondaryClothKind;
}

interface LifelikeChannel {
  bindings: BlendshapeBinding[];
  vrmExprNames: string[];
  toggleItems: ModelToggleItem[];
}

interface LifelikeExpressions {
  blink: LifelikeChannel;
  smile: LifelikeChannel;
  relaxed: LifelikeChannel;
  blush: LifelikeChannel;
  surprised: LifelikeChannel;
  sleepy: LifelikeChannel;
  manualConflictToggles: ModelToggleItem[];
  restLeftEyeQ: THREE.Quaternion | null;
  restRightEyeQ: THREE.Quaternion | null;
}

export interface PhysicsCharacterInstance {
  instanceId: string;
  modelId: string;
  name: string;
  isFromPool: boolean;
  mode: CharacterPhysicsMode;
  scale: number;
  vrm: VRM | null;
  visualRoot: THREE.Group;
  colliderProxyGroup: THREE.Group;
  bodies: Record<RagdollPartKey, CANNON.Body>;
  partCapsuleHalfLen: Record<RagdollPartKey, number>;
  partCapsuleRadius: Record<RagdollPartKey, number>;
  proxies: Record<RagdollPartKey, THREE.Mesh>;
  proxyMats: Record<RagdollPartKey, THREE.ShaderMaterial>;
  constraints: CANNON.Constraint[];
  constraintsAttached: boolean;
  pinnedParts: Set<RagdollPartKey>;
  posedDirs: Partial<Record<RagdollPartKey, THREE.Vector3>>;
  posedQuats: Partial<Record<RagdollPartKey, THREE.Quaternion>>;
  poseRootQuat: THREE.Quaternion;
  restHeadLocalUp: THREE.Vector3;
  clothBones: SecondaryClothBone[];
  bones: MappedBones;
  restHipsLocalPos: THREE.Vector3 | null;
  restHipsWorldPos: THREE.Vector3;
  restWorldQuats: Partial<Record<RagdollPartKey, THREE.Quaternion>>;
  avatarForward: THREE.Vector3;
  avatarRight: THREE.Vector3;
  restArmDirL: THREE.Vector3;
  restArmDirR: THREE.Vector3;
  restForearmDirL: THREE.Vector3;
  restForearmDirR: THREE.Vector3;
  restThighDirL: THREE.Vector3;
  restThighDirR: THREE.Vector3;
  restShinDirL: THREE.Vector3;
  restShinDirR: THREE.Vector3;
  pelvisOffsetFromFloor: number;
  toggles: ModelToggleItem[];
  meshesById: Map<string, THREE.Object3D[]>;
  blendshapesById: Map<string, BlendshapeBinding[]>;
  cleanupUrls: string[];
  grabbedBy: string | null;
  lookAtPlayer: boolean;
  thrustEnabled: boolean;
  thrustSpeed: number;
  thrustPhase: number;
  poseDropping: boolean;
  poseDropVelY: number;
  moveRingGroup: THREE.Group;
  moveRingOuter: THREE.Mesh;
  moveRingDisc: THREE.Mesh;
  moveRingOuterMat: THREE.MeshBasicMaterial;
  moveRingDiscMat: THREE.MeshBasicMaterial;
  contactShadow: THREE.Mesh;
  contactShadowMat: THREE.MeshBasicMaterial;
  life: LifelikeExpressions;
  nextBlinkAt: number;
  blinkVal: number;
  blinkClosing: boolean;
  doubleBlinkQueued: boolean;
  grabReaction: number;
  saccadeTargetYaw: number;
  saccadeTargetPitch: number;
  nextSaccadeAt: number;
  softBodyState: SoftBodySpringState;
  softPhysUniforms: SoftPhysicsUniforms;
}

// Pre-allocated scratch math objects (Zero GC inside simulation tick)
const _tmpQuat = new THREE.Quaternion();
const _tmpRootQuat = new THREE.Quaternion();
const _tmpDeltaQuat = new THREE.Quaternion();
const _tmpParentWorldQ = new THREE.Quaternion();
const _tmpInvParentQ = new THREE.Quaternion();
const _tmpTargetDir = new THREE.Vector3();
const _tmpTargetDir2 = new THREE.Vector3();
const _tmpAxis = new THREE.Vector3();
const _tmpVec = new THREE.Vector3();
const _tmpVecB = new THREE.Vector3();
const _tmpUp = new THREE.Vector3();
const _tmpRightW = new THREE.Vector3();
const _tmpUpW = new THREE.Vector3();
const _tmpFwdW = new THREE.Vector3();
const _tmpNegFwd = new THREE.Vector3();
const _segA = new THREE.Vector3();
const _segB = new THREE.Vector3();
const _segClosest = new THREE.Vector3();
const _limbOrigin = new THREE.Vector3();
const _limbMid = new THREE.Vector3();
const _limbAim = new THREE.Vector3();
const _clothCurPos = new THREE.Vector3();
const _clothRestW = new THREE.Vector3();
const _clothRestTipW = new THREE.Vector3();
const _clothAccel = new THREE.Vector3();
const _clothDesiredW = new THREE.Vector3();
const _clothDesiredL = new THREE.Vector3();
const _clothSwingQ = new THREE.Quaternion();
const _clothTargetQ = new THREE.Quaternion();
const _clothColCenter = new THREE.Vector3();
const _clothPush = new THREE.Vector3();
const _tmpEuler = new THREE.Euler();
const _poseEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _poseBasisMat = new THREE.Matrix4();
const _poseBasisInvMat = new THREE.Matrix4();
const _poseDeltaMat = new THREE.Matrix4();
const _lookMatRest = new THREE.Matrix4();
const _lookMatTarget = new THREE.Matrix4();
const _lookDeltaQ = new THREE.Quaternion();
const _rayFrom = new CANNON.Vec3();
const _rayTo = new CANNON.Vec3();
const _rayHit = new CANNON.RaycastResult();
const _tmpPlaneQuat = new THREE.Quaternion().setFromEuler(
  new THREE.Euler(-Math.PI / 2, 0, 0)
);
const CLOTH_COLLIDE_KEYS: readonly RagdollPartKey[] = [
  'head',
  'torso',
  'pelvis',
  'leftUpperArm',
  'rightUpperArm',
  'leftThigh',
  'rightThigh',
];
const _cannonZeroVec = new CANNON.Vec3(0, 0, 0);
const _cannonLiftVec = new CANNON.Vec3(0, 0, 0);

const _boxLocalPt = new THREE.Vector3();
const _boxClampedPt = new THREE.Vector3();
const _boxDelta = new THREE.Vector3();
const _boxQuat = new THREE.Quaternion();
const _boxInvQuat = new THREE.Quaternion();
const _thrustOffsetRoot = new THREE.Vector3();
const _thrustOffsetW = new THREE.Vector3();
const _sbStepHeadW = new THREE.Vector3();
const _sbStepChestW = new THREE.Vector3();
const _sbStepPelvisW = new THREE.Vector3();
const _sbStepChestQ = new THREE.Quaternion();
const _sbStepPelvisQ = new THREE.Quaternion();
const _sbLTTop = new THREE.Vector3();
const _sbLTBot = new THREE.Vector3();
const _sbRTTop = new THREE.Vector3();
const _sbRTBot = new THREE.Vector3();

function clampCharRelativeQuat(
  q: THREE.Quaternion,
  avatarRight: THREE.Vector3,
  avatarForward: THREE.Vector3,
  maxYaw: number,
  minPitch: number,
  maxPitch: number,
  maxRoll: number,
  outQ: THREE.Quaternion
): THREE.Quaternion {
  _tmpNegFwd.copy(avatarForward).negate();
  _poseBasisMat.makeBasis(avatarRight, THREE.Object3D.DEFAULT_UP, _tmpNegFwd);
  _poseBasisInvMat.copy(_poseBasisMat).transpose();

  _poseDeltaMat.makeRotationFromQuaternion(q);
  _poseDeltaMat.premultiply(_poseBasisInvMat).multiply(_poseBasisMat);
  _poseEuler.setFromRotationMatrix(_poseDeltaMat, 'YXZ');

  _poseEuler.y = THREE.MathUtils.clamp(_poseEuler.y, -maxYaw, maxYaw);
  _poseEuler.x = THREE.MathUtils.clamp(_poseEuler.x, minPitch, maxPitch);
  _poseEuler.z = THREE.MathUtils.clamp(_poseEuler.z, -maxRoll, maxRoll);

  _poseDeltaMat.makeRotationFromEuler(_poseEuler);
  _poseDeltaMat.premultiply(_poseBasisMat).multiply(_poseBasisInvMat);
  return outQ.setFromRotationMatrix(_poseDeltaMat).normalize();
}

function createSoftRimMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#38bdf8') },
      uOpacity: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPosition.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vec3 n = normalize(vNormalV);
        vec3 v = normalize(vViewPos);
        float rim = 1.0 - abs(dot(n, v));
        float glow = pow(clamp(rim, 0.0, 1.0), 2.15);
        float alpha = (0.04 + glow * 0.96) * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    visible: false,
  });
}

function closestPointOnSegment(
  p: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3,
  out: THREE.Vector3
): THREE.Vector3 {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq < 1e-6) return out.copy(a);
  const t = Math.max(
    0,
    Math.min(
      1,
      ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lenSq
    )
  );
  return out.set(a.x + abx * t, a.y + aby * t, a.z + abz * t);
}

export class SanctuaryPhysicsWorld {
  public readonly world: CANNON.World;
  private grabBehavior: GrabBehavior = 'physics';
  private currentTheme: RoomTheme = 'loft';
  private readonly envBodies: CANNON.Body[] = [];
  private readonly xrPlaneBodies = new Map<
    object,
    { body: CANNON.Body | null; lastChanged: number; shadowMesh: THREE.Mesh | null }
  >();
  private readonly xrMeshBodies = new Map<
    object,
    { body: CANNON.Body; lastChanged: number }
  >();
  private readonly xrShadowMat = new THREE.ShadowMaterial({ opacity: 0.34 });
  private contactShadowTex: THREE.CanvasTexture | null = null;
  private xrSyncTick = 0;
  private roomScalePolygon: { x: number; z: number }[] = [];
  private roomScaleCenter = new THREE.Vector3(0, 0, -0.5);
  private readonly ragdollMat: CANNON.Material;
  private readonly envMat: CANNON.Material;
  private readonly activeGrabs = new Map<
    string,
    {
      instance: PhysicsCharacterInstance;
      partKey: GrabPartKey;
      offset: THREE.Vector3;
      targetPos: THREE.Vector3;
      prevBodyPos: THREE.Vector3;
      startCtrlQuat: THREE.Quaternion;
      currentCtrlQuat: THREE.Quaternion;
      hasCtrlQuat: boolean;
      startPartQuat: THREE.Quaternion;
      wasPinMode: boolean;
    }
  >();

  constructor() {
    this.world = new CANNON.World();
    this.world.gravity.set(0, -9.81, 0);
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    const solver = new CANNON.GSSolver();
    solver.iterations = 18;
    solver.tolerance = 0.0006;
    this.world.solver = solver;

    this.ragdollMat = new CANNON.Material('ragdoll');
    this.envMat = new CANNON.Material('env');
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.ragdollMat, this.envMat, {
        friction: 0.56,
        restitution: 0.02,
        contactEquationStiffness: 1e7,
        contactEquationRelaxation: 3,
      })
    );
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.ragdollMat, this.ragdollMat, {
        friction: 0.36,
        restitution: 0.02,
        contactEquationStiffness: 5e6,
        contactEquationRelaxation: 4,
      })
    );

    this.rebuildEnvironmentColliders('loft');
  }

  public setGrabBehavior(behavior: GrabBehavior): void {
    this.grabBehavior = behavior;
  }

  public getGrabBehavior(): GrabBehavior {
    return this.grabBehavior;
  }

  private getPartWorldSegment(
    inst: PhysicsCharacterInstance,
    partKey: RagdollPartKey,
    outA: THREE.Vector3,
    outB: THREE.Vector3
  ): boolean {
    const bones = inst.bones;
    const s = inst.scale;
    switch (partKey) {
      case 'pelvis': {
        if (bones.hips) {
          bones.hips.getWorldPosition(outA);
          const upRef = bones.spine ?? bones.chest;
          if (upRef) {
            upRef.getWorldPosition(outB);
            _limbAim.subVectors(outB, outA);
            if (_limbAim.lengthSq() > 1e-5) {
              _limbAim.normalize().multiplyScalar(0.05 * s);
              outB.copy(outA).add(_limbAim);
              outA.sub(_limbAim);
              return true;
            }
          }
          outB.copy(outA).addScaledVector(THREE.Object3D.DEFAULT_UP, 0.05 * s);
          outA.addScaledVector(THREE.Object3D.DEFAULT_UP, -0.05 * s);
          return true;
        }
        break;
      }
      case 'torso': {
        const aNode = bones.spine ?? bones.hips;
        const bNode = bones.chest ?? bones.head;
        if (aNode && bNode) {
          aNode.getWorldPosition(outA);
          bNode.getWorldPosition(outB);
          if (bNode === bones.head) {
            outB.lerpVectors(outA, outB, 0.72);
          }
          if (outA.distanceToSquared(outB) > 1e-5) return true;
        }
        break;
      }
      case 'head': {
        if (bones.head) {
          bones.head.getWorldPosition(outA);
          bones.head.getWorldQuaternion(_tmpQuat);
          _tmpUp.copy(inst.restHeadLocalUp).applyQuaternion(_tmpQuat);
          outA.addScaledVector(_tmpUp, 0.095 * s);
          outB.copy(outA);
          return true;
        }
        break;
      }
      case 'leftUpperArm':
        if (bones.leftUpperArm && bones.leftLowerArm) {
          bones.leftUpperArm.getWorldPosition(outA);
          bones.leftLowerArm.getWorldPosition(outB);
          if (outA.distanceToSquared(outB) > 1e-5) return true;
        }
        break;
      case 'leftLowerArm':
        if (bones.leftLowerArm && bones.leftHand) {
          bones.leftLowerArm.getWorldPosition(outA);
          bones.leftHand.getWorldPosition(outB);
          if (outA.distanceToSquared(outB) > 1e-5) return true;
        }
        break;
      case 'rightUpperArm':
        if (bones.rightUpperArm && bones.rightLowerArm) {
          bones.rightUpperArm.getWorldPosition(outA);
          bones.rightLowerArm.getWorldPosition(outB);
          if (outA.distanceToSquared(outB) > 1e-5) return true;
        }
        break;
      case 'rightLowerArm':
        if (bones.rightLowerArm && bones.rightHand) {
          bones.rightLowerArm.getWorldPosition(outA);
          bones.rightHand.getWorldPosition(outB);
          if (outA.distanceToSquared(outB) > 1e-5) return true;
        }
        break;
      case 'leftThigh':
        if (bones.leftUpperLeg && bones.leftLowerLeg) {
          bones.leftUpperLeg.getWorldPosition(outA);
          bones.leftLowerLeg.getWorldPosition(outB);
          if (outA.distanceToSquared(outB) > 1e-5) return true;
        }
        break;
      case 'leftShin':
        if (bones.leftLowerLeg && bones.leftFoot) {
          bones.leftLowerLeg.getWorldPosition(outA);
          bones.leftFoot.getWorldPosition(outB);
          if (outA.distanceToSquared(outB) > 1e-5) return true;
        }
        break;
      case 'rightThigh':
        if (bones.rightUpperLeg && bones.rightLowerLeg) {
          bones.rightUpperLeg.getWorldPosition(outA);
          bones.rightLowerLeg.getWorldPosition(outB);
          if (outA.distanceToSquared(outB) > 1e-5) return true;
        }
        break;
      case 'rightShin':
        if (bones.rightLowerLeg && bones.rightFoot) {
          bones.rightLowerLeg.getWorldPosition(outA);
          bones.rightFoot.getWorldPosition(outB);
          if (outA.distanceToSquared(outB) > 1e-5) return true;
        }
        break;
    }

    const b = inst.bodies[partKey];
    const halfLen = inst.partCapsuleHalfLen[partKey] * s;
    _tmpQuat.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
    _tmpVec.set(0, halfLen, 0).applyQuaternion(_tmpQuat);
    outA.set(b.position.x - _tmpVec.x, b.position.y - _tmpVec.y, b.position.z - _tmpVec.z);
    outB.set(b.position.x + _tmpVec.x, b.position.y + _tmpVec.y, b.position.z + _tmpVec.z);
    return false;
  }

  public findNearestGrabbable(
    worldPos: THREE.Vector3,
    maxDist: number,
    instances: PhysicsCharacterInstance[],
    outHitPoint: THREE.Vector3
  ): {
    instance: PhysicsCharacterInstance;
    partKey: GrabPartKey;
    distance: number;
  } | null {
    let bestScore = maxDist;
    let bestDist = maxDist;
    let bestInst: PhysicsCharacterInstance | null = null;
    let bestKey: GrabPartKey = 'pelvis';

    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i];
      for (let p = 0; p < ALL_PART_KEYS.length; p++) {
        const k = ALL_PART_KEYS[p];
        const radius = inst.partCapsuleRadius[k] * inst.scale;
        this.getPartWorldSegment(inst, k, _segA, _segB);
        closestPointOnSegment(worldPos, _segA, _segB, _segClosest);
        const rawDist = worldPos.distanceTo(_segClosest);
        const surfDist = Math.max(0, rawDist - radius * 0.72);

        // Give peripheral limbs (hands/forearms/head/feet) slight priority over large pelvis/torso
        const isLimb =
          k === 'leftLowerArm' ||
          k === 'rightLowerArm' ||
          k === 'head' ||
          k === 'leftShin' ||
          k === 'rightShin';
        const score = surfDist - (isLimb ? 0.025 : 0);

        if (surfDist < maxDist && score < bestScore) {
          bestScore = score;
          bestDist = surfDist;
          bestInst = inst;
          bestKey = k;
          outHitPoint.copy(_segClosest);
        }
      }

      // Also check floor Move Ring disc underneath the character
      const ringPos = inst.moveRingGroup.position;
      const ringScale = Math.max(0.55, inst.scale);
      const ringR = 0.34 * ringScale;
      const horizDist = Math.hypot(worldPos.x - ringPos.x, worldPos.z - ringPos.z);
      const radialExcess = Math.max(0, horizDist - ringR);
      const vertDist = Math.abs(worldPos.y - ringPos.y);
      const ringDist = Math.hypot(radialExcess, vertDist);
      if (ringDist < maxDist && ringDist < bestScore) {
        bestScore = ringDist;
        bestDist = ringDist;
        bestInst = inst;
        bestKey = 'moveRing';
        outHitPoint.set(
          THREE.MathUtils.clamp(worldPos.x, ringPos.x - ringR, ringPos.x + ringR),
          ringPos.y,
          THREE.MathUtils.clamp(worldPos.z, ringPos.z - ringR, ringPos.z + ringR)
        );
      }
    }

    return bestInst
      ? { instance: bestInst, partKey: bestKey, distance: bestDist }
      : null;
  }

  public updatePartHighlights(
    instances: PhysicsCharacterInstance[],
    hovered: Map<PhysicsCharacterInstance, Set<GrabPartKey>>,
    grabbed: Map<PhysicsCharacterInstance, Set<GrabPartKey>>,
    pinMode: boolean,
    pulse: number
  ): void {
    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i];
      const hovSet = hovered.get(inst);
      const grabSet = grabbed.get(inst);
      for (let p = 0; p < ALL_PART_KEYS.length; p++) {
        const k = ALL_PART_KEYS[p];
        const mat = inst.proxyMats[k];
        if (grabSet?.has(k)) {
          mat.visible = true;
          mat.uniforms.uColor.value.set(pinMode ? '#e879f9' : '#fb7185');
          mat.uniforms.uOpacity.value = 0.55;
        } else if (hovSet?.has(k)) {
          mat.visible = true;
          mat.uniforms.uColor.value.set(pinMode ? '#c084fc' : '#38bdf8');
          mat.uniforms.uOpacity.value = 0.28 + pulse * 0.14;
        } else {
          mat.visible = false;
          mat.uniforms.uOpacity.value = 0;
        }
      }

      if (grabSet?.has('moveRing')) {
        inst.moveRingOuterMat.color.set(pinMode ? '#e879f9' : '#fb7185');
        inst.moveRingOuterMat.opacity = 0.96;
        inst.moveRingDiscMat.color.set(pinMode ? '#e879f9' : '#fb7185');
        inst.moveRingDiscMat.opacity = 0.28;
      } else if (hovSet?.has('moveRing')) {
        inst.moveRingOuterMat.color.set(pinMode ? '#c084fc' : '#38bdf8');
        inst.moveRingOuterMat.opacity = 0.9;
        inst.moveRingDiscMat.color.set(pinMode ? '#c084fc' : '#38bdf8');
        inst.moveRingDiscMat.opacity = 0.18 + pulse * 0.08;
      } else {
        inst.moveRingOuterMat.color.set('#38bdf8');
        inst.moveRingOuterMat.opacity = 0.44;
        inst.moveRingDiscMat.color.set('#38bdf8');
        inst.moveRingDiscMat.opacity = 0.06;
      }
    }
  }

  public clearXrRoomColliders(scene: THREE.Scene): void {
    this.xrPlaneBodies.forEach((entry) => {
      if (entry.body) this.world.removeBody(entry.body);
      if (entry.shadowMesh) {
        scene.remove(entry.shadowMesh);
        entry.shadowMesh.geometry.dispose();
      }
    });
    this.xrPlaneBodies.clear();

    this.xrMeshBodies.forEach((entry) => {
      this.world.removeBody(entry.body);
    });
    this.xrMeshBodies.clear();

    this.xrSyncTick = 0;
    this.roomScalePolygon = [];
    this.roomScaleCenter.set(0, 0, -0.5);
  }

  private clampHorizontalInPlace(
    pos: { x: number; z: number },
    margin: number,
    theme: RoomTheme = this.currentTheme
  ): boolean {
    if (this.roomScalePolygon.length >= 3) {
      const isSafe = (x: number, z: number) =>
        isPointInPolygon(x, z, this.roomScalePolygon) &&
        minDistToPolygonEdges(x, z, this.roomScalePolygon) >= margin;

      if (isSafe(pos.x, pos.z)) return false;

      // Project onto nearest polygon edge + nudge inward toward room center
      let bestEdgeX = this.roomScaleCenter.x;
      let bestEdgeZ = this.roomScaleCenter.z;
      let bestDistSq = Infinity;
      const poly = this.roomScalePolygon;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const ax = poly[j].x;
        const az = poly[j].z;
        const bx = poly[i].x;
        const bz = poly[i].z;
        const dx = bx - ax;
        const dz = bz - az;
        const lenSq = dx * dx + dz * dz;
        const t =
          lenSq > 1e-8
            ? Math.max(0, Math.min(1, ((pos.x - ax) * dx + (pos.z - az) * dz) / lenSq))
            : 0;
        const px = ax + t * dx;
        const pz = az + t * dz;
        const dSq = (pos.x - px) * (pos.x - px) + (pos.z - pz) * (pos.z - pz);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestEdgeX = px;
          bestEdgeZ = pz;
        }
      }

      const toCx = this.roomScaleCenter.x - bestEdgeX;
      const toCz = this.roomScaleCenter.z - bestEdgeZ;
      const toLen = Math.hypot(toCx, toCz);
      if (toLen > 1e-4) {
        const nx = bestEdgeX + (toCx / toLen) * margin;
        const nz = bestEdgeZ + (toCz / toLen) * margin;
        if (isSafe(nx, nz)) {
          pos.x = nx;
          pos.z = nz;
          return true;
        }
      }

      for (const t of [0.85, 0.7, 0.5, 0.25, 0]) {
        const tx = THREE.MathUtils.lerp(this.roomScaleCenter.x, pos.x, t);
        const tz = THREE.MathUtils.lerp(this.roomScaleCenter.z, pos.z, t);
        if (isSafe(tx, tz)) {
          pos.x = tx;
          pos.z = tz;
          return true;
        }
      }
      pos.x = this.roomScaleCenter.x;
      pos.z = this.roomScaleCenter.z;
      return true;
    }

    const oldX = pos.x;
    const oldZ = pos.z;
    if (theme === 'loft') {
      pos.x = THREE.MathUtils.clamp(pos.x, -3.15 + margin, 3.15 - margin);
      pos.z = THREE.MathUtils.clamp(pos.z, -2.42 + margin, 2.75 - margin);
    } else if (theme === 'tatami') {
      pos.x = THREE.MathUtils.clamp(pos.x, -2.75 + margin, 2.75 - margin);
      pos.z = THREE.MathUtils.clamp(pos.z, -2.28 + margin, 2.65 - margin);
    } else if (theme === 'terrace') {
      pos.x = THREE.MathUtils.clamp(pos.x, -3.05 + margin, 3.05 - margin);
      pos.z = THREE.MathUtils.clamp(pos.z, -2.4 + margin, 2.75 - margin);
    } else {
      pos.x = THREE.MathUtils.clamp(pos.x, -2.6 + margin, 2.6 - margin);
      pos.z = THREE.MathUtils.clamp(pos.z, -2.6 + margin, 2.6 - margin);
    }
    return Math.abs(pos.x - oldX) > 1e-5 || Math.abs(pos.z - oldZ) > 1e-5;
  }

  public clampToRoomScale(
    desired: THREE.Vector3,
    theme: RoomTheme = 'loft'
  ): THREE.Vector3 {
    const out = desired.clone();
    out.y = Math.max(0.35, out.y);

    if (this.roomScalePolygon.length >= 3) {
      this.clampHorizontalInPlace(out, 0.22, theme);
      return out;
    }

    if (theme === 'loft') {
      out.x = THREE.MathUtils.clamp(out.x, -1.1, 1.1);
      out.z = THREE.MathUtils.clamp(out.z, -0.95, 1.4);
    } else if (theme === 'tatami') {
      out.x = THREE.MathUtils.clamp(out.x, -1.2, 1.2);
      out.z = THREE.MathUtils.clamp(out.z, -1.1, 1.4);
    } else {
      out.x = THREE.MathUtils.clamp(out.x, -1.4, 1.4);
      out.z = THREE.MathUtils.clamp(out.z, -1.4, 1.4);
    }
    return out;
  }

  public findSafeSpawnInFrontOfUser(
    camPos: THREE.Vector3,
    forwardDir: THREE.Vector3,
    theme: RoomTheme = 'loft'
  ): THREE.Vector3 {
    const dir = forwardDir.clone();
    dir.y = 0;
    if (dir.lengthSq() < 0.001) dir.set(0, 0, -1);
    dir.normalize();

    let spawnDist = 0.82;
    const from = new CANNON.Vec3(
      camPos.x,
      Math.max(0.75, camPos.y - 0.35),
      camPos.z
    );
    const to = new CANNON.Vec3(
      camPos.x + dir.x * 1.1,
      from.y,
      camPos.z + dir.z * 1.1
    );
    const wallHit = new CANNON.RaycastResult();
    this.world.raycastClosest(
      from,
      to,
      { collisionFilterMask: COLLISION_GROUP_ENV, skipBackfaces: true },
      wallHit
    );
    if (wallHit.hasHit) {
      spawnDist = Math.min(spawnDist, Math.max(0.2, wallHit.distance - 0.45));
    }

    const desired = new THREE.Vector3(
      camPos.x + dir.x * spawnDist,
      0.35,
      camPos.z + dir.z * spawnDist
    );
    const clamped = this.clampToRoomScale(desired, theme);

    const downFrom = new CANNON.Vec3(
      clamped.x,
      Math.max(1.8, camPos.y),
      clamped.z
    );
    const downTo = new CANNON.Vec3(clamped.x, -0.5, clamped.z);
    const floorHit = new CANNON.RaycastResult();
    this.world.raycastClosest(
      downFrom,
      downTo,
      { collisionFilterMask: COLLISION_GROUP_ENV, skipBackfaces: true },
      floorHit
    );
    if (floorHit.hasHit) {
      clamped.y = Math.max(0.05, floorHit.hitPointWorld.y + 0.18);
    }

    return clamped;
  }

  public syncXrRoomColliders(
    frame: XRFrame,
    refSpace: XRReferenceSpace | null,
    boundedRefSpace: XRBoundedReferenceSpace | null,
    scene: THREE.Scene
  ): void {
    const activeRef = refSpace ?? boundedRefSpace;
    if (!activeRef) return;

    const boundsSource = (refSpace as XRBoundedReferenceSpace | null)
      ?.boundsGeometry?.length
      ? (refSpace as XRBoundedReferenceSpace)
      : boundedRefSpace;

    if (
      this.roomScalePolygon.length === 0 &&
      boundsSource?.boundsGeometry &&
      boundsSource.boundsGeometry.length >= 3
    ) {
      const pts = boundsSource.boundsGeometry;
      this.roomScalePolygon = pts.map((p) => ({ x: p.x, z: p.z }));

      let cx = 0;
      let cz = 0;
      for (const p of pts) {
        cx += p.x;
        cz += p.z;
      }
      this.roomScaleCenter.set(cx / pts.length, 0, cz / pts.length);
    }

    this.xrSyncTick = (this.xrSyncTick + 1) % 6;
    if (this.xrSyncTick !== 1) return;

    const anyFrame = frame as unknown as {
      detectedPlanes?: Set<{
        polygon: DOMPointReadOnly[];
        planeSpace: XRSpace;
        lastChangedTime: number;
        semanticLabel?: string;
      }>;
      detectedMeshes?: Set<{
        vertices: Float32Array;
        indices: Uint32Array;
        meshSpace: XRSpace;
        lastChangedTime: number;
        semanticLabel?: string;
      }>;
    };

    if (anyFrame.detectedPlanes) {
      const seen = new Set<object>();
      anyFrame.detectedPlanes.forEach((plane) => {
        seen.add(plane);
        const existing = this.xrPlaneBodies.get(plane);
        if (existing && existing.lastChanged === plane.lastChangedTime) {
          return;
        }
        const pose = frame.getPose(plane.planeSpace, activeRef);
        if (!pose || plane.polygon.length < 3) return;

        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (const pt of plane.polygon) {
          if (pt.x < minX) minX = pt.x;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.z < minZ) minZ = pt.z;
          if (pt.z > maxZ) maxZ = pt.z;
        }
        const width = Math.max(0.12, maxX - minX);
        const depth = Math.max(0.12, maxZ - minZ);
        const cx = (minX + maxX) * 0.5;
        const cz = (minZ + maxZ) * 0.5;
        const thickness = 0.05;

        if (existing) {
          if (existing.body) this.world.removeBody(existing.body);
          if (existing.shadowMesh) {
            scene.remove(existing.shadowMesh);
            existing.shadowMesh.geometry.dispose();
          }
        }

        const localCenter = new THREE.Vector3(cx, -thickness * 0.5, cz);
        const worldQuat = new THREE.Quaternion(
          pose.transform.orientation.x,
          pose.transform.orientation.y,
          pose.transform.orientation.z,
          pose.transform.orientation.w
        );
        const worldPos = new THREE.Vector3(
          pose.transform.position.x,
          pose.transform.position.y,
          pose.transform.position.z
        ).add(localCenter.clone().applyQuaternion(worldQuat));

        _tmpUp.set(0, 1, 0).applyQuaternion(worldQuat);
        const label = (plane.semanticLabel ?? '').toLowerCase();
        const isCeiling =
          label === 'ceiling' ||
          (worldPos.y > 1.85 && Math.abs(_tmpUp.y) > 0.7);
        if (isCeiling) return;

        const isHorizontal = Math.abs(_tmpUp.y) > 0.75;
        const isFloorPlane =
          label === 'floor' || (isHorizontal && Math.abs(worldPos.y) < 0.05);

        // Only collide with horizontal furniture surfaces and explicit walls (floor already exists at y=0)
        let body: CANNON.Body | null = null;
        if (!isFloorPlane && (isHorizontal || label === 'wall_face')) {
          const marginScale = isHorizontal ? 0.94 : 1.0;
          body = new CANNON.Body({
            mass: 0,
            material: this.envMat,
            collisionFilterGroup: COLLISION_GROUP_ENV,
            collisionFilterMask: COLLISION_GROUP_RAGDOLL,
          });
          body.addShape(
            new CANNON.Box(
              new CANNON.Vec3(
                width * 0.5 * marginScale,
                thickness * 0.5,
                depth * 0.5 * marginScale
              )
            )
          );
          body.position.set(worldPos.x, worldPos.y, worldPos.z);
          body.quaternion.set(worldQuat.x, worldQuat.y, worldQuat.z, worldQuat.w);
          this.world.addBody(body);
        }

        let shadowMesh: THREE.Mesh | null = null;
        if (isHorizontal) {
          shadowMesh = new THREE.Mesh(
            new THREE.PlaneGeometry(width, depth),
            this.xrShadowMat
          );
          const surfacePos = new THREE.Vector3(cx, 0.003, cz)
            .applyQuaternion(worldQuat)
            .add(
              new THREE.Vector3(
                pose.transform.position.x,
                pose.transform.position.y,
                pose.transform.position.z
              )
            );
          shadowMesh.position.copy(surfacePos);
          shadowMesh.quaternion.copy(worldQuat).multiply(_tmpPlaneQuat);
          shadowMesh.receiveShadow = true;
          scene.add(shadowMesh);
        }

        this.xrPlaneBodies.set(plane, {
          body,
          lastChanged: plane.lastChangedTime,
          shadowMesh,
        });
      });

      Array.from(this.xrPlaneBodies.entries()).forEach(([plane, entry]) => {
        if (!seen.has(plane)) {
          if (entry.body) this.world.removeBody(entry.body);
          if (entry.shadowMesh) {
            scene.remove(entry.shadowMesh);
            entry.shadowMesh.geometry.dispose();
          }
          this.xrPlaneBodies.delete(plane);
        }
      });
    }

    if (anyFrame.detectedMeshes) {
      const seenMeshes = new Set<object>();
      anyFrame.detectedMeshes.forEach((mesh) => {
        seenMeshes.add(mesh);
        const existing = this.xrMeshBodies.get(mesh);
        if (existing && existing.lastChanged === mesh.lastChangedTime) {
          return;
        }
        const pose = frame.getPose(mesh.meshSpace, activeRef);
        if (!pose || mesh.vertices.length < 9) return;

        if (existing) {
          this.world.removeBody(existing.body);
        }

        const label = (mesh.semanticLabel ?? '').toLowerCase();
        if (/global_mesh|room|wall|floor|ceiling|door|window|other/.test(label)) {
          return;
        }

        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        const v = mesh.vertices;
        for (let i = 0; i < v.length; i += 3) {
          if (v[i] < minX) minX = v[i];
          if (v[i] > maxX) maxX = v[i];
          if (v[i + 1] < minY) minY = v[i + 1];
          if (v[i + 1] > maxY) maxY = v[i + 1];
          if (v[i + 2] < minZ) minZ = v[i + 2];
          if (v[i + 2] > maxZ) maxZ = v[i + 2];
        }

        const hx = Math.max(0.05, (maxX - minX) * 0.5);
        const hy = Math.max(0.04, (maxY - minY) * 0.5);
        const hz = Math.max(0.05, (maxZ - minZ) * 0.5);

        // Skip huge / concave room shells whose AABB blocks open floor space
        if (hx > 0.95 || hz > 0.95 || hy > 0.85 || hx * hy * hz > 1.0) {
          return;
        }

        const localCenter = new THREE.Vector3(
          (minX + maxX) * 0.5,
          (minY + maxY) * 0.5,
          (minZ + maxZ) * 0.5
        );
        const worldQuat = new THREE.Quaternion(
          pose.transform.orientation.x,
          pose.transform.orientation.y,
          pose.transform.orientation.z,
          pose.transform.orientation.w
        );
        const worldPos = new THREE.Vector3(
          pose.transform.position.x,
          pose.transform.position.y,
          pose.transform.position.z
        ).add(localCenter.applyQuaternion(worldQuat));

        const body = new CANNON.Body({
          mass: 0,
          material: this.envMat,
          collisionFilterGroup: COLLISION_GROUP_ENV,
          collisionFilterMask: COLLISION_GROUP_RAGDOLL,
        });
        body.addShape(
          new CANNON.Box(new CANNON.Vec3(hx * 0.88, hy * 0.9, hz * 0.88))
        );
        body.position.set(worldPos.x, worldPos.y, worldPos.z);
        body.quaternion.set(worldQuat.x, worldQuat.y, worldQuat.z, worldQuat.w);
        this.world.addBody(body);

        this.xrMeshBodies.set(mesh, {
          body,
          lastChanged: mesh.lastChangedTime,
        });
      });

      Array.from(this.xrMeshBodies.entries()).forEach(([mesh, entry]) => {
        if (!seenMeshes.has(mesh)) {
          this.world.removeBody(entry.body);
          this.xrMeshBodies.delete(mesh);
        }
      });
    }
  }

  public rebuildEnvironmentColliders(theme: RoomTheme): void {
    this.currentTheme = theme;
    this.envBodies.forEach((b) => this.world.removeBody(b));
    this.envBodies.length = 0;

    const floor = new CANNON.Body({
      mass: 0,
      material: this.envMat,
      collisionFilterGroup: COLLISION_GROUP_ENV,
      collisionFilterMask: COLLISION_GROUP_RAGDOLL,
    });
    floor.addShape(new CANNON.Plane());
    floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    this.world.addBody(floor);
    this.envBodies.push(floor);

    if (theme === 'passthrough') return;

    const addBox = (
      x: number,
      y: number,
      z: number,
      hx: number,
      hy: number,
      hz: number
    ) => {
      const b = new CANNON.Body({
        mass: 0,
        material: this.envMat,
        collisionFilterGroup: COLLISION_GROUP_ENV,
        collisionFilterMask: COLLISION_GROUP_RAGDOLL,
      });
      b.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)));
      b.position.set(x, y, z);
      this.world.addBody(b);
      this.envBodies.push(b);
    };

    if (theme === 'loft') {
      addBox(-0.1, 0.22, -1.44, 1.15, 0.22, 0.45);
      addBox(-0.1, 0.65, -1.86, 1.18, 0.3, 0.12);
      addBox(-1.75, 0.22, 0.55, 0.46, 0.22, 0.9);
      addBox(0.05, 0.22, -0.25, 0.59, 0.22, 0.34);
      addBox(1.55, 0.215, 0.48, 0.38, 0.215, 0.38);
      // Full room boundary walls
      addBox(0, 1.8, -2.55, 3.6, 1.8, 0.12);
      addBox(0, 1.8, 2.9, 3.6, 1.8, 0.12);
      addBox(-3.35, 1.8, 0.2, 0.12, 1.8, 2.9);
      addBox(3.35, 1.8, 0.2, 0.12, 1.8, 2.9);
    } else if (theme === 'tatami') {
      addBox(0, 0.19, -0.35, 0.65, 0.19, 0.55);
      addBox(-1.75, 0.11, 0.65, 0.48, 0.11, 0.92);
      addBox(0, 1.4, -2.4, 3.1, 1.4, 0.12);
      addBox(0, 1.4, 2.8, 3.1, 1.4, 0.12);
      addBox(-2.95, 1.4, 0.2, 0.12, 1.4, 2.75);
      addBox(2.95, 1.4, 0.2, 0.12, 1.4, 2.75);
    } else if (theme === 'terrace') {
      addBox(-0.05, 0.22, -1.35, 1.1, 0.22, 0.44);
      addBox(-1.68, 0.21, 0.5, 0.45, 0.21, 0.9);
      addBox(0, 0.225, -0.25, 0.52, 0.225, 0.52);
      addBox(0, 0.62, -2.52, 3.4, 0.62, 0.08);
      addBox(0, 0.62, 2.9, 3.4, 0.62, 0.08);
      addBox(-3.2, 0.62, 0.2, 0.08, 0.62, 2.85);
      addBox(3.2, 0.62, 0.2, 0.08, 0.62, 2.85);
    }
  }

  public spawnCharacter(
    modelId: string,
    name: string,
    asset: LoadedAvatarAsset,
    isFromPool: boolean,
    desiredPos: THREE.Vector3,
    theme: RoomTheme,
    scene: THREE.Scene
  ): PhysicsCharacterInstance {
    this.currentTheme = theme;
    const spawnPos = this.clampToRoomScale(desiredPos, theme);
    const instanceId = `inst_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    const visualRoot = asset.sceneRoot;
    visualRoot.position.set(0, 0, 0);
    visualRoot.quaternion.identity();
    visualRoot.scale.setScalar(1);
    scene.add(visualRoot);

    const bones = extractMappedBones(visualRoot, asset.vrm);
    visualRoot.updateMatrixWorld(true);

    const restHipsLocalPos = bones.hips ? bones.hips.position.clone() : null;

    const getLocalAvatarPos = (
      bone: THREE.Object3D | null,
      fallback: THREE.Vector3
    ) => {
      if (!bone) return fallback.clone();
      const v = new THREE.Vector3();
      bone.getWorldPosition(v);
      const valid =
        Number.isFinite(v.x) &&
        Number.isFinite(v.y) &&
        Number.isFinite(v.z) &&
        Math.abs(v.x) < 2.5 &&
        v.y >= -0.2 &&
        v.y < 2.8 &&
        Math.abs(v.z) < 2.5;
      return valid ? v : fallback.clone();
    };

    const rPelvis = getLocalAvatarPos(bones.hips, new THREE.Vector3(0, 0.88, 0));
    const rTorso = getLocalAvatarPos(
      bones.chest ?? bones.spine,
      new THREE.Vector3(0, 1.18, 0)
    );
    const rHead = getLocalAvatarPos(bones.head, new THREE.Vector3(0, 1.48, 0));
    const rLUA = getLocalAvatarPos(
      bones.leftUpperArm,
      new THREE.Vector3(0.18, 1.32, 0)
    );
    const rLLA = getLocalAvatarPos(
      bones.leftLowerArm,
      new THREE.Vector3(0.36, 1.18, 0)
    );
    const rLHand = getLocalAvatarPos(
      bones.leftHand,
      rLLA.clone().add(new THREE.Vector3(0.16, -0.1, 0))
    );
    const rRUA = getLocalAvatarPos(
      bones.rightUpperArm,
      new THREE.Vector3(-0.18, 1.32, 0)
    );
    const rRLA = getLocalAvatarPos(
      bones.rightLowerArm,
      new THREE.Vector3(-0.36, 1.18, 0)
    );
    const rRHand = getLocalAvatarPos(
      bones.rightHand,
      rRLA.clone().add(new THREE.Vector3(-0.16, -0.1, 0))
    );
    const rLThigh = getLocalAvatarPos(
      bones.leftUpperLeg,
      new THREE.Vector3(0.1, 0.72, 0)
    );
    const rLShin = getLocalAvatarPos(
      bones.leftLowerLeg,
      new THREE.Vector3(0.1, 0.36, 0)
    );
    const rLFoot = getLocalAvatarPos(
      bones.leftFoot,
      rLShin.clone().add(new THREE.Vector3(0, -0.34, 0))
    );
    const rRThigh = getLocalAvatarPos(
      bones.rightUpperLeg,
      new THREE.Vector3(-0.1, 0.72, 0)
    );
    const rRShin = getLocalAvatarPos(
      bones.rightLowerLeg,
      new THREE.Vector3(-0.1, 0.36, 0)
    );
    const rRFoot = getLocalAvatarPos(
      bones.rightFoot,
      rRShin.clone().add(new THREE.Vector3(0, -0.34, 0))
    );

    const avatarRight = rRUA.clone().sub(rLUA);
    avatarRight.y = 0;
    if (avatarRight.lengthSq() < 0.002) {
      avatarRight.set(-1, 0, 0);
    } else {
      avatarRight.normalize();
    }
    const avatarForward = new THREE.Vector3()
      .crossVectors(new THREE.Vector3(0, 1, 0), avatarRight)
      .normalize();

    const dirOr = (from: THREE.Vector3, to: THREE.Vector3, fb: THREE.Vector3) => {
      const d = to.clone().sub(from);
      return d.lengthSq() > 0.0005 ? d.normalize() : fb.clone();
    };

    const restArmDirL = dirOr(
      rLUA,
      rLLA,
      new THREE.Vector3().copy(avatarRight).negate()
    );
    const restArmDirR = dirOr(rRUA, rRLA, avatarRight);
    const restForearmDirL = dirOr(rLLA, rLHand, restArmDirL);
    const restForearmDirR = dirOr(rRLA, rRHand, restArmDirR);
    const restThighDirL = dirOr(rLThigh, rLShin, new THREE.Vector3(0, -1, 0));
    const restThighDirR = dirOr(rRThigh, rRShin, new THREE.Vector3(0, -1, 0));
    const restShinDirL = dirOr(rLShin, rLFoot, new THREE.Vector3(0, -1, 0));
    const restShinDirR = dirOr(rRShin, rRFoot, new THREE.Vector3(0, -1, 0));

    const minAvatarY = Math.min(rLShin.y, rRShin.y, rPelvis.y - 0.5);
    const safeOffsetY = Math.max(0.35, spawnPos.y) - Math.min(0, minAvatarY);
    const worldOffset = new THREE.Vector3(spawnPos.x, safeOffsetY, spawnPos.z);

    const pPelvis = rPelvis.clone().add(worldOffset);
    const pTorso = rTorso.clone().add(worldOffset);
    const pHead = rHead.clone().add(worldOffset);
    const pLUA = rLUA.clone().add(worldOffset);
    const pLLA = rLLA.clone().add(worldOffset);
    const pRUA = rRUA.clone().add(worldOffset);
    const pRLA = rRLA.clone().add(worldOffset);
    const pLThigh = rLThigh.clone().add(worldOffset);
    const pLShin = rLShin.clone().add(worldOffset);
    const pRThigh = rRThigh.clone().add(worldOffset);
    const pRShin = rRShin.clone().add(worldOffset);

    const pelvisOffsetFromFloor = Math.max(0.68, Math.min(1.35, rPelvis.y));

    const torsoSpan = Math.max(0.16, Math.min(0.4, rPelvis.distanceTo(rHead) * 0.44));
    const armSpanL = Math.max(0.14, Math.min(0.32, rLUA.distanceTo(rLLA)));
    const forearmSpanL = Math.max(0.14, Math.min(0.3, rLLA.distanceTo(rLHand)));
    const armSpanR = Math.max(0.14, Math.min(0.32, rRUA.distanceTo(rRLA)));
    const forearmSpanR = Math.max(0.14, Math.min(0.3, rRLA.distanceTo(rRHand)));
    const thighSpanL = Math.max(0.2, Math.min(0.42, rLThigh.distanceTo(rLShin)));
    const shinSpanL = Math.max(0.22, Math.min(0.44, rLShin.distanceTo(rLFoot)));
    const thighSpanR = Math.max(0.2, Math.min(0.42, rRThigh.distanceTo(rRShin)));
    const shinSpanR = Math.max(0.22, Math.min(0.44, rRShin.distanceTo(rRFoot)));

    const makeCapsuleBody = (
      key: RagdollPartKey,
      mass: number,
      pos: THREE.Vector3,
      radius: number,
      axisDir?: THREE.Vector3,
      halfSpan?: number
    ) => {
      const b = new CANNON.Body({
        mass,
        material: this.ragdollMat,
        linearDamping: 0.34,
        angularDamping: 0.72,
        collisionFilterGroup: PART_GROUP_BIT[key],
        collisionFilterMask: PART_COLLISION_MASK[key],
      });
      if (axisDir && halfSpan && halfSpan > 0.02) {
        const d = axisDir;
        b.addShape(
          new CANNON.Sphere(radius),
          new CANNON.Vec3(-d.x * halfSpan, -d.y * halfSpan, -d.z * halfSpan)
        );
        b.addShape(
          new CANNON.Sphere(radius),
          new CANNON.Vec3(d.x * halfSpan, d.y * halfSpan, d.z * halfSpan)
        );
      } else {
        b.addShape(new CANNON.Sphere(radius));
      }
      b.position.set(pos.x, pos.y, pos.z);
      this.world.addBody(b);
      return b;
    };

    const torsoAxis = dirOr(rPelvis, rHead, new THREE.Vector3(0, 1, 0));
    const bodies: Record<RagdollPartKey, CANNON.Body> = {
      pelvis: makeCapsuleBody('pelvis', 14, pPelvis, 0.105),
      torso: makeCapsuleBody('torso', 18, pTorso, 0.115, torsoAxis, torsoSpan * 0.25),
      head: makeCapsuleBody('head', 5, pHead, 0.105),
      leftUpperArm: makeCapsuleBody('leftUpperArm', 2.5, pLUA, 0.046, restArmDirL, armSpanL * 0.26),
      leftLowerArm: makeCapsuleBody('leftLowerArm', 1.8, pLLA, 0.04, restForearmDirL, forearmSpanL * 0.26),
      rightUpperArm: makeCapsuleBody('rightUpperArm', 2.5, pRUA, 0.046, restArmDirR, armSpanR * 0.26),
      rightLowerArm: makeCapsuleBody('rightLowerArm', 1.8, pRLA, 0.04, restForearmDirR, forearmSpanR * 0.26),
      leftThigh: makeCapsuleBody('leftThigh', 5.5, pLThigh, 0.066, restThighDirL, thighSpanL * 0.28),
      leftShin: makeCapsuleBody('leftShin', 3.5, pLShin, 0.052, restShinDirL, shinSpanL * 0.28),
      rightThigh: makeCapsuleBody('rightThigh', 5.5, pRThigh, 0.066, restThighDirR, thighSpanR * 0.28),
      rightShin: makeCapsuleBody('rightShin', 3.5, pRShin, 0.052, restShinDirR, shinSpanR * 0.28),
    };

    const constraints: CANNON.Constraint[] = [];
    const isFiniteVec = (v: CANNON.Vec3) =>
      Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

    const link = (
      bodyA: CANNON.Body,
      bodyB: CANNON.Body,
      worldJoint: THREE.Vector3,
      angle = 1.1,
      twist = 0.5
    ) => {
      if (bodyA.position.distanceTo(bodyB.position) < 0.01) {
        bodyB.position.y += 0.08;
      }
      const pivotA = new CANNON.Vec3(
        worldJoint.x - bodyA.position.x,
        worldJoint.y - bodyA.position.y,
        worldJoint.z - bodyA.position.z
      );
      const pivotB = new CANNON.Vec3(
        worldJoint.x - bodyB.position.x,
        worldJoint.y - bodyB.position.y,
        worldJoint.z - bodyB.position.z
      );
      if (!isFiniteVec(pivotA) || !isFiniteVec(pivotB)) return;
      const ax = new CANNON.Vec3(
        bodyB.position.x - bodyA.position.x,
        bodyB.position.y - bodyA.position.y,
        bodyB.position.z - bodyA.position.z
      );
      if (ax.lengthSquared() < 1e-6) {
        ax.set(0, 1, 0);
      } else {
        ax.normalize();
      }
      const c = new CANNON.ConeTwistConstraint(bodyA, bodyB, {
        pivotA,
        pivotB,
        axisA: ax.clone(),
        axisB: ax.clone(),
        angle,
        twistAngle: twist,
      });
      this.world.addConstraint(c);
      constraints.push(c);
    };

    const mid = (a: THREE.Vector3, b: THREE.Vector3) =>
      a.clone().add(b).multiplyScalar(0.5);

    // Loose natural human joint constraints so Ragdoll drapes cleanly and collides naturally
    link(bodies.pelvis, bodies.torso, mid(pPelvis, pTorso), 0.68, 0.48);
    link(bodies.torso, bodies.head, mid(pTorso, pHead), 0.78, 0.75);
    link(bodies.torso, bodies.leftUpperArm, pLUA, 1.55, 0.85);
    link(bodies.leftUpperArm, bodies.leftLowerArm, pLLA, 1.45, 0.55);
    link(bodies.torso, bodies.rightUpperArm, pRUA, 1.55, 0.85);
    link(bodies.rightUpperArm, bodies.rightLowerArm, pRLA, 1.45, 0.55);
    link(bodies.pelvis, bodies.leftThigh, pLThigh, 1.42, 0.55);
    link(bodies.leftThigh, bodies.leftShin, pLShin, 1.32, 0.35);
    link(bodies.pelvis, bodies.rightThigh, pRThigh, 1.42, 0.55);
    link(bodies.rightThigh, bodies.rightShin, pRShin, 1.32, 0.35);

    bodies.torso.angularVelocity.set(
      (Math.random() - 0.5) * 0.6,
      (Math.random() - 0.5) * 0.3,
      (Math.random() - 0.5) * 0.6
    );

    // Smooth anatomical Capsule/Sphere proxies (zero big rectangular boxes!)
    const colliderProxyGroup = new THREE.Group();
    const proxies = {} as Record<RagdollPartKey, THREE.Mesh>;
    const proxyMats = {} as Record<RagdollPartKey, THREE.ShaderMaterial>;

    const partSpecs: Record<
      RagdollPartKey,
      { radius: number; halfLen: number; isSphere?: boolean }
    > = {
      pelvis: { radius: 0.115, halfLen: 0.05 },
      torso: { radius: 0.125, halfLen: torsoSpan * 0.42 },
      head: { radius: 0.115, halfLen: 0.0, isSphere: true },
      leftUpperArm: { radius: 0.052, halfLen: armSpanL * 0.34 },
      leftLowerArm: { radius: 0.045, halfLen: forearmSpanL * 0.36 },
      rightUpperArm: { radius: 0.052, halfLen: armSpanR * 0.34 },
      rightLowerArm: { radius: 0.045, halfLen: forearmSpanR * 0.36 },
      leftThigh: { radius: 0.072, halfLen: thighSpanL * 0.36 },
      leftShin: { radius: 0.058, halfLen: shinSpanL * 0.38 },
      rightThigh: { radius: 0.072, halfLen: thighSpanR * 0.36 },
      rightShin: { radius: 0.058, halfLen: shinSpanR * 0.38 },
    };

    const partCapsuleHalfLen = {} as Record<RagdollPartKey, number>;
    const partCapsuleRadius = {} as Record<RagdollPartKey, number>;

    ALL_PART_KEYS.forEach((key) => {
      const spec = partSpecs[key];
      partCapsuleHalfLen[key] = spec.halfLen;
      partCapsuleRadius[key] = spec.radius;
      const mat = createSoftRimMaterial();
      const geom = spec.isSphere
        ? new THREE.SphereGeometry(spec.radius, 16, 12)
        : new THREE.CapsuleGeometry(spec.radius, spec.halfLen * 2, 6, 14);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.userData.instanceId = instanceId;
      mesh.userData.partKey = key;
      mesh.renderOrder = 8;
      colliderProxyGroup.add(mesh);
      proxies[key] = mesh;
      proxyMats[key] = mat;
    });
    scene.add(colliderProxyGroup);

    const restWorldQuats: Partial<Record<RagdollPartKey, THREE.Quaternion>> = {};
    const partBoneMap: [RagdollPartKey, THREE.Object3D | null][] = [
      ['pelvis', bones.hips],
      ['torso', bones.spine ?? bones.chest],
      ['head', bones.head],
      ['leftUpperArm', bones.leftUpperArm],
      ['leftLowerArm', bones.leftLowerArm],
      ['rightUpperArm', bones.rightUpperArm],
      ['rightLowerArm', bones.rightLowerArm],
      ['leftThigh', bones.leftUpperLeg],
      ['leftShin', bones.leftLowerLeg],
      ['rightThigh', bones.rightUpperLeg],
      ['rightShin', bones.rightLowerLeg],
    ];
    partBoneMap.forEach(([pk, node]) => {
      if (node) {
        const q = new THREE.Quaternion();
        node.getWorldQuaternion(q);
        restWorldQuats[pk] = q;
      }
    });

    const restHeadLocalUp = new THREE.Vector3(0, 1, 0);
    if (restWorldQuats.head) {
      restHeadLocalUp.applyQuaternion(restWorldQuats.head.clone().invert()).normalize();
    }

    if (!this.contactShadowTex) {
      this.contactShadowTex = createContactShadowTexture();
    }
    const contactShadowMat = new THREE.MeshBasicMaterial({
      map: this.contactShadowTex,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.76, 0.76),
      contactShadowMat
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.set(pPelvis.x, 0.005, pPelvis.z);
    contactShadow.renderOrder = 1;
    scene.add(contactShadow);

    // Floor Move Circle underneath character for effortless whole-body room translation
    const moveRingGroup = new THREE.Group();
    moveRingGroup.position.set(pPelvis.x, 0.014, pPelvis.z);

    const moveRingOuterMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.44,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const moveRingOuter = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.34, 48),
      moveRingOuterMat
    );
    moveRingOuter.rotation.x = -Math.PI / 2;
    moveRingOuter.renderOrder = 5;
    moveRingGroup.add(moveRingOuter);

    // Directional notch indicating front facing direction
    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, 0.41);
    arrowShape.lineTo(-0.045, 0.345);
    arrowShape.lineTo(0.045, 0.345);
    arrowShape.closePath();
    const moveRingArrow = new THREE.Mesh(
      new THREE.ShapeGeometry(arrowShape),
      moveRingOuterMat
    );
    moveRingArrow.rotation.x = Math.PI / 2;
    moveRingArrow.position.y = 0.001;
    moveRingArrow.renderOrder = 5;
    moveRingGroup.add(moveRingArrow);

    const moveRingDiscMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.06,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const moveRingDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.34, 48),
      moveRingDiscMat
    );
    moveRingDisc.rotation.x = -Math.PI / 2;
    moveRingDisc.renderOrder = 4;
    moveRingDisc.userData.instanceId = instanceId;
    moveRingDisc.userData.partKey = 'moveRing';
    moveRingDisc.userData.isMoveRing = true;
    moveRingGroup.add(moveRingDisc);
    scene.add(moveRingGroup);

    const meshRoleMap = buildMeshRoleMap(visualRoot, asset.toggles);
    const clothBones = extractSecondaryClothBones(
      visualRoot,
      bones,
      asset.vrm,
      asset.physBoneNames,
      meshRoleMap,
      avatarForward
    );
    const activeSpringBoneSet = new Set<THREE.Object3D>(
      clothBones.map((cb) => cb.bone)
    );
    const softPhysUniforms = bakeAvatarSoftPhysics(
      visualRoot,
      meshRoleMap,
      bones,
      activeSpringBoneSet,
      asset.vrm,
      avatarForward,
      avatarRight,
      rHead,
      rTorso,
      rPelvis
    );
    const softBodyState = createSoftBodySpringState();
    const life = extractLifelikeExpressions(
      asset.blendshapesById,
      asset.toggles,
      asset.vrm,
      bones
    );

    return {
      instanceId,
      modelId,
      name,
      isFromPool,
      mode: 'sleep',
      scale: 1.0,
      vrm: asset.vrm,
      visualRoot,
      colliderProxyGroup,
      bodies,
      partCapsuleHalfLen,
      partCapsuleRadius,
      proxies,
      proxyMats,
      constraints,
      constraintsAttached: true,
      pinnedParts: new Set<RagdollPartKey>(),
      posedDirs: {},
      posedQuats: {},
      poseRootQuat: new THREE.Quaternion(),
      restHeadLocalUp,
      clothBones,
      bones,
      restHipsLocalPos,
      restHipsWorldPos: rPelvis.clone(),
      restWorldQuats,
      avatarForward,
      avatarRight,
      restArmDirL,
      restArmDirR,
      restForearmDirL,
      restForearmDirR,
      restThighDirL,
      restThighDirR,
      restShinDirL,
      restShinDirR,
      pelvisOffsetFromFloor,
      toggles: asset.toggles,
      meshesById: asset.meshesById,
      blendshapesById: asset.blendshapesById,
      cleanupUrls: asset.cleanupUrls,
      grabbedBy: null,
      lookAtPlayer: false,
      thrustEnabled: false,
      thrustSpeed: 1.0,
      thrustPhase: 0,
      poseDropping: false,
      poseDropVelY: 0,
      moveRingGroup,
      moveRingOuter,
      moveRingDisc,
      moveRingOuterMat,
      moveRingDiscMat,
      contactShadow,
      contactShadowMat,
      life,
      nextBlinkAt: -1,
      blinkVal: 0,
      blinkClosing: false,
      doubleBlinkQueued: false,
      grabReaction: 0,
      saccadeTargetYaw: 0,
      saccadeTargetPitch: 0,
      nextSaccadeAt: 2.0,
      softBodyState,
      softPhysUniforms,
    };
  }

  private getPoseFloorOffset(inst: PhysicsCharacterInstance): number {
    let baseFactor = inst.pelvisOffsetFromFloor;
    switch (inst.mode) {
      case 'sit':
        baseFactor = inst.pelvisOffsetFromFloor * 0.50;
        break;
      case 'kneel':
        baseFactor = inst.pelvisOffsetFromFloor * 0.56;
        break;
      case 'all_fours':
        baseFactor = inst.pelvisOffsetFromFloor * 0.48;
        break;
      case 'recline':
        baseFactor = inst.pelvisOffsetFromFloor * 0.24;
        break;
      case 'lie_back':
        baseFactor = Math.max(0.12, inst.pelvisOffsetFromFloor * 0.14);
        break;
      default:
        baseFactor = inst.pelvisOffsetFromFloor;
        break;
    }
    const targetOffset = baseFactor * inst.scale;
    _tmpVec.copy(THREE.Object3D.DEFAULT_UP).applyQuaternion(inst.poseRootQuat);
    const uprightFactor = Math.max(0.28, Math.abs(_tmpVec.y));
    return Math.max(0.12 * inst.scale, targetOffset * uprightFactor);
  }

  public setLookAtPlayer(
    inst: PhysicsCharacterInstance,
    enabled: boolean
  ): void {
    inst.lookAtPlayer = enabled;
    if (enabled) {
      delete inst.posedQuats.head;
    }
  }

  public setThrustEnabled(
    inst: PhysicsCharacterInstance,
    enabled: boolean
  ): void {
    inst.thrustEnabled = enabled;
    if (!enabled) {
      inst.thrustPhase = 0;
    }
  }

  public adjustThrustSpeed(
    inst: PhysicsCharacterInstance,
    delta: number
  ): void {
    inst.thrustSpeed = Math.round(
      THREE.MathUtils.clamp(inst.thrustSpeed + delta, 0.25, 3.0) * 100
    ) / 100;
  }

  public setCharacterMode(
    inst: PhysicsCharacterInstance,
    mode: CharacterPhysicsMode
  ): void {
    inst.mode = mode;
    inst.pinnedParts.clear();
    inst.posedDirs = {};
    inst.posedQuats = {};
    inst.poseRootQuat.identity();
    inst.poseDropping = false;
    inst.poseDropVelY = 0;
    const pelvis = inst.bodies.pelvis;

    if (mode === 'sleep') {
      ALL_PART_KEYS.forEach((k) => {
        const b = inst.bodies[k];
        b.type = CANNON.Body.DYNAMIC;
        b.collisionFilterGroup = PART_GROUP_BIT[k];
        b.collisionFilterMask = PART_COLLISION_MASK[k];
        b.angularFactor.set(1, 1, 1);
        b.velocity.set(0, 0, 0);
        b.angularVelocity.set(0, 0, 0);
        b.wakeUp();
      });
      if (!inst.constraintsAttached) {
        inst.constraints.forEach((c) => this.world.addConstraint(c));
        inst.constraintsAttached = true;
      }
    } else {
      if (inst.constraintsAttached) {
        inst.constraints.forEach((c) => this.world.removeConstraint(c));
        inst.constraintsAttached = false;
      }
      // Keep ALL bodies KINEMATIC in Pose Modes; surface & boundary collisions are resolved cleanly in step()
      ALL_PART_KEYS.forEach((k) => {
        const b = inst.bodies[k];
        b.type = CANNON.Body.KINEMATIC;
        b.collisionFilterMask = 0;
        b.angularFactor.set(0, 0, 0);
        b.velocity.set(0, 0, 0);
        b.angularVelocity.set(0, 0, 0);
      });

      const targetOffset = this.getPoseFloorOffset(inst);
      pelvis.quaternion.set(0, 0, 0, 1);
      if (pelvis.position.y < targetOffset) {
        pelvis.position.y = targetOffset;
      } else if (
        (mode === 'lie_back' || mode === 'recline' || mode === 'all_fours' || mode === 'kneel') &&
        pelvis.position.y > targetOffset + 0.35
      ) {
        pelvis.position.y = targetOffset;
      }
      this.clampHorizontalInPlace(pelvis.position, 0.24 * inst.scale, this.currentTheme);
    }
  }

  public rotateCharacter(
    inst: PhysicsCharacterInstance,
    yawDelta: number,
    pitchDelta: number,
    rollDelta: number
  ): void {
    const applyRot = (q: THREE.Quaternion) => {
      if (Math.abs(yawDelta) > 1e-5) {
        _tmpDeltaQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yawDelta);
        q.premultiply(_tmpDeltaQuat);
      }
      if (Math.abs(pitchDelta) > 1e-5) {
        _tmpDeltaQuat.setFromAxisAngle(inst.avatarRight, pitchDelta);
        q.multiply(_tmpDeltaQuat);
      }
      if (Math.abs(rollDelta) > 1e-5) {
        _tmpDeltaQuat.setFromAxisAngle(inst.avatarForward, rollDelta);
        q.multiply(_tmpDeltaQuat);
      }
      q.normalize();
    };

    if (inst.mode === 'sleep') {
      // Rotate entire sleeping ragdoll smoothly around pelvis center
      _tmpDeltaQuat.identity();
      applyRot(_tmpDeltaQuat);
      const px = inst.bodies.pelvis.position.x;
      const py = inst.bodies.pelvis.position.y;
      const pz = inst.bodies.pelvis.position.z;
      ALL_PART_KEYS.forEach((k) => {
        const b = inst.bodies[k];
        _tmpVec.set(b.position.x - px, b.position.y - py, b.position.z - pz);
        _tmpVec.applyQuaternion(_tmpDeltaQuat);
        b.position.set(px + _tmpVec.x, Math.max(0.06, py + _tmpVec.y), pz + _tmpVec.z);
        _tmpQuat.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
        _tmpQuat.premultiply(_tmpDeltaQuat).normalize();
        b.quaternion.set(_tmpQuat.x, _tmpQuat.y, _tmpQuat.z, _tmpQuat.w);
        b.velocity.set(0, 0, 0);
        b.angularVelocity.set(0, 0, 0);
      });
      return;
    }

    applyRot(inst.poseRootQuat);
    this.activeGrabs.forEach((grab) => {
      if (grab.instance === inst && (grab.partKey === 'pelvis' || grab.partKey === 'moveRing')) {
        applyRot(grab.startPartQuat);
      }
    });
    const minY = this.getPoseFloorOffset(inst);
    if (inst.bodies.pelvis.position.y < minY) {
      inst.bodies.pelvis.position.y = minY;
    }
    inst.bodies.pelvis.quaternion.set(
      inst.poseRootQuat.x,
      inst.poseRootQuat.y,
      inst.poseRootQuat.z,
      inst.poseRootQuat.w
    );
  }

  public rotatePosedCharacter(
    inst: PhysicsCharacterInstance,
    yawDelta: number,
    pitchDelta: number,
    rollDelta: number
  ): void {
    this.rotateCharacter(inst, yawDelta, pitchDelta, rollDelta);
  }

  public resetPose(inst: PhysicsCharacterInstance): void {
    inst.posedDirs = {};
    inst.posedQuats = {};
    inst.poseRootQuat.identity();
    if (inst.mode !== 'sleep') {
      const minY = this.getPoseFloorOffset(inst);
      if (inst.bodies.pelvis.position.y < minY) {
        inst.bodies.pelvis.position.y = minY;
      }
      inst.bodies.pelvis.quaternion.set(0, 0, 0, 1);
      inst.bodies.pelvis.velocity.set(0, 0, 0);
      inst.bodies.pelvis.angularVelocity.set(0, 0, 0);
    }
  }

  public unpinCharacter(inst: PhysicsCharacterInstance): void {
    if (inst.pinnedParts.size === 0) return;
    inst.pinnedParts.clear();
    if (inst.mode === 'sleep') {
      ALL_PART_KEYS.forEach((k) => {
        const b = inst.bodies[k];
        b.type = CANNON.Body.DYNAMIC;
        b.collisionFilterGroup = PART_GROUP_BIT[k];
        b.collisionFilterMask = PART_COLLISION_MASK[k];
        b.angularFactor.set(1, 1, 1);
        b.velocity.set(0, 0, 0);
        b.angularVelocity.set(0, 0, 0);
        b.wakeUp();
      });
    } else {
      const pelvis = inst.bodies.pelvis;
      pelvis.type = CANNON.Body.KINEMATIC;
      pelvis.collisionFilterMask = 0;
      pelvis.angularFactor.set(0, 0, 0);
      pelvis.velocity.set(0, 0, 0);
      pelvis.angularVelocity.set(0, 0, 0);
    }
  }

  public setCharacterScale(
    inst: PhysicsCharacterInstance,
    newScale: number
  ): void {
    const clamped = Math.max(0.25, Math.min(1.4, newScale));
    inst.scale = clamped;
    inst.visualRoot.scale.setScalar(clamped);
    inst.colliderProxyGroup.scale.setScalar(1);
    ALL_PART_KEYS.forEach((k) => {
      inst.proxies[k].scale.setScalar(clamped);
    });
    if (inst.mode !== 'sleep') {
      const minY = this.getPoseFloorOffset(inst);
      if (inst.bodies.pelvis.position.y < minY) {
        inst.bodies.pelvis.position.y = minY;
      }
    }
  }

  public dropAboveFloor(
    inst: PhysicsCharacterInstance,
    theme: RoomTheme = 'loft'
  ): void {
    this.unpinCharacter(inst);
    const p = inst.bodies.pelvis.position;
    const clamped = this.clampToRoomScale(
      new THREE.Vector3(p.x, 1.35, p.z),
      theme
    );
    const dx = clamped.x - p.x;
    const dz = clamped.z - p.z;
    if (inst.mode !== 'sleep') {
      inst.bodies.pelvis.position.set(
        clamped.x,
        Math.max(p.y, this.getPoseFloorOffset(inst) + 0.45),
        clamped.z
      );
      inst.bodies.pelvis.velocity.set(0, 0, 0);
      inst.poseDropping = true;
      inst.poseDropVelY = 0;
      return;
    }
    const liftY = Math.max(0.5, 1.35 - p.y);
    ALL_PART_KEYS.forEach((k) => {
      const b = inst.bodies[k];
      b.position.x += dx;
      b.position.y += liftY;
      b.position.z += dz;
      b.velocity.set(0, -0.3, 0);
      b.wakeUp();
    });
  }

  private setPartDynamic(inst: PhysicsCharacterInstance, key: RagdollPartKey): void {
    const b = inst.bodies[key];
    inst.pinnedParts.delete(key);
    b.type = CANNON.Body.DYNAMIC;
    b.collisionFilterGroup = PART_GROUP_BIT[key];
    b.collisionFilterMask = PART_COLLISION_MASK[key];
    b.angularFactor.set(1, 1, 1);
    b.wakeUp();
  }

  private setPartPinned(inst: PhysicsCharacterInstance, key: RagdollPartKey): void {
    const b = inst.bodies[key];
    inst.pinnedParts.add(key);
    b.type = CANNON.Body.KINEMATIC;
    b.collisionFilterMask = 0;
    b.velocity.set(0, 0, 0);
    b.angularVelocity.set(0, 0, 0);
  }

  public startGrab(
    grabId: string,
    inst: PhysicsCharacterInstance,
    partKey: GrabPartKey,
    worldHitPoint: THREE.Vector3,
    worldQuat?: THREE.Quaternion
  ): void {
    this.endGrab(grabId);
    const pinMode = this.grabBehavior === 'pin';
    inst.grabReaction = 1.0;
    inst.poseDropping = false;
    inst.poseDropVelY = 0;

    if (partKey === 'moveRing') {
      // Whole-body floor ring translation in both Sleep and Pose modes!
      if (inst.mode === 'sleep') {
        ALL_PART_KEYS.forEach((k) => {
          const b = inst.bodies[k];
          b.velocity.set(0, 0, 0);
          b.angularVelocity.set(0, 0, 0);
        });
      }
      const pelvis = inst.bodies.pelvis;
      const offset = new THREE.Vector3(
        worldHitPoint.x - pelvis.position.x,
        worldHitPoint.y - pelvis.position.y,
        worldHitPoint.z - pelvis.position.z
      );
      inst.grabbedBy = grabId;
      this.activeGrabs.set(grabId, {
        instance: inst,
        partKey: 'moveRing',
        offset,
        targetPos: worldHitPoint.clone(),
        prevBodyPos: new THREE.Vector3(
          pelvis.position.x,
          pelvis.position.y,
          pelvis.position.z
        ),
        startCtrlQuat: worldQuat ? worldQuat.clone() : new THREE.Quaternion(),
        currentCtrlQuat: worldQuat ? worldQuat.clone() : new THREE.Quaternion(),
        hasCtrlQuat: Boolean(worldQuat),
        startPartQuat: inst.poseRootQuat.clone(),
        wasPinMode: pinMode,
      });
      return;
    }

    const heldKey: RagdollPartKey = partKey;

    if (inst.mode === 'sleep') {
      if (pinMode) {
        if (heldKey !== 'pelvis' && heldKey !== 'torso') {
          this.setPartPinned(inst, 'pelvis');
          this.setPartPinned(inst, 'torso');
        }
        this.setPartPinned(inst, heldKey);
        if (heldKey === 'leftUpperArm' && !inst.pinnedParts.has('leftLowerArm')) {
          this.setPartDynamic(inst, 'leftLowerArm');
        } else if (
          heldKey === 'rightUpperArm' &&
          !inst.pinnedParts.has('rightLowerArm')
        ) {
          this.setPartDynamic(inst, 'rightLowerArm');
        } else if (heldKey === 'leftThigh' && !inst.pinnedParts.has('leftShin')) {
          this.setPartDynamic(inst, 'leftShin');
        } else if (heldKey === 'rightThigh' && !inst.pinnedParts.has('rightShin')) {
          this.setPartDynamic(inst, 'rightShin');
        }
      } else {
        this.unpinCharacter(inst);
        const targetBody = inst.bodies[heldKey];
        targetBody.linearDamping = 0.62;
        targetBody.angularDamping = 0.86;
        targetBody.wakeUp();
        if (heldKey !== 'pelvis') {
          inst.bodies.pelvis.linearDamping = 0.62;
          inst.bodies.pelvis.angularDamping = 0.85;
        }
      }
    } else {
      const pelvis = inst.bodies.pelvis;
      pelvis.type = CANNON.Body.KINEMATIC;
      pelvis.collisionFilterMask = 0;
      pelvis.angularFactor.set(0, 0, 0);
      pelvis.velocity.set(0, 0, 0);
      pelvis.angularVelocity.set(0, 0, 0);
      if (pinMode) {
        this.setPartPinned(inst, 'pelvis');
      }
    }

    const targetBody = inst.bodies[heldKey];
    const offset = new THREE.Vector3(
      worldHitPoint.x - targetBody.position.x,
      worldHitPoint.y - targetBody.position.y,
      worldHitPoint.z - targetBody.position.z
    );

    let startPartQuat = new THREE.Quaternion();
    if (inst.mode !== 'sleep' && heldKey === 'pelvis') {
      startPartQuat.copy(inst.poseRootQuat);
    } else if (inst.mode === 'sleep') {
      startPartQuat.set(
        targetBody.quaternion.x,
        targetBody.quaternion.y,
        targetBody.quaternion.z,
        targetBody.quaternion.w
      );
    } else if (inst.posedQuats[heldKey]) {
      startPartQuat.copy(inst.posedQuats[heldKey]!);
    } else {
      // Capture current bone pose delta in root space so wrist rotation never snaps to identity
      const boneNode =
        heldKey === 'head'
          ? inst.bones.head
          : heldKey === 'torso'
            ? (inst.bones.spine ?? inst.bones.chest)
            : null;
      const restW = inst.restWorldQuats[heldKey];
      if (boneNode && restW) {
        boneNode.getWorldQuaternion(_tmpQuat);
        _tmpRootQuat.copy(inst.visualRoot.quaternion).invert();
        _tmpInvParentQ.copy(restW).invert();
        startPartQuat.copy(_tmpRootQuat).multiply(_tmpQuat).multiply(_tmpInvParentQ).normalize();
      }
    }

    inst.grabbedBy = grabId;
    this.activeGrabs.set(grabId, {
      instance: inst,
      partKey: heldKey,
      offset,
      targetPos: worldHitPoint.clone(),
      prevBodyPos: new THREE.Vector3(
        targetBody.position.x,
        targetBody.position.y,
        targetBody.position.z
      ),
      startCtrlQuat: worldQuat ? worldQuat.clone() : new THREE.Quaternion(),
      currentCtrlQuat: worldQuat ? worldQuat.clone() : new THREE.Quaternion(),
      hasCtrlQuat: Boolean(worldQuat),
      startPartQuat,
      wasPinMode: pinMode,
    });
  }

  public moveGrab(
    grabId: string,
    worldPos: THREE.Vector3,
    worldQuat?: THREE.Quaternion
  ): void {
    const entry = this.activeGrabs.get(grabId);
    if (!entry) return;
    entry.targetPos.copy(worldPos);
    if (worldQuat) {
      if (!entry.hasCtrlQuat) {
        entry.startCtrlQuat.copy(worldQuat);
        entry.hasCtrlQuat = true;
      }
      entry.currentCtrlQuat.copy(worldQuat);
    }
  }

  public endGrab(grabId: string): void {
    const entry = this.activeGrabs.get(grabId);
    if (!entry) return;

    const inst = entry.instance;
    inst.bodies.pelvis.linearDamping = 0.34;
    inst.bodies.pelvis.angularDamping = 0.76;

    if (entry.partKey === 'moveRing') {
      if (inst.mode === 'sleep') {
        ALL_PART_KEYS.forEach((k) => {
          const b = inst.bodies[k];
          b.velocity.set(0, -0.05, 0);
          b.angularVelocity.set(0, 0, 0);
          b.wakeUp();
        });
      } else {
        const pelvis = inst.bodies.pelvis;
        pelvis.velocity.set(0, 0, 0);
        pelvis.angularVelocity.set(0, 0, 0);
      }
    } else {
      const heldKey = entry.partKey;
      const heldBody = inst.bodies[heldKey];
      heldBody.linearDamping = 0.34;
      heldBody.angularDamping = 0.76;

      if (inst.mode !== 'sleep') {
        const pelvis = inst.bodies.pelvis;
        pelvis.type = CANNON.Body.KINEMATIC;
        pelvis.collisionFilterMask = 0;
        pelvis.velocity.set(0, 0, 0);
        pelvis.angularVelocity.set(0, 0, 0);
        const minY = this.getPoseFloorOffset(inst);
        if (pelvis.position.y < minY) {
          pelvis.position.y = minY;
        }
      } else if (entry.wasPinMode || this.grabBehavior === 'pin') {
        if (heldKey === 'pelvis' || heldKey === 'torso') {
          ALL_PART_KEYS.forEach((k) => this.setPartPinned(inst, k));
        } else {
          this.setPartPinned(inst, heldKey);
          if (heldKey === 'leftUpperArm') this.setPartPinned(inst, 'leftLowerArm');
          if (heldKey === 'rightUpperArm') this.setPartPinned(inst, 'rightLowerArm');
          if (heldKey === 'leftThigh') this.setPartPinned(inst, 'leftShin');
          if (heldKey === 'rightThigh') this.setPartPinned(inst, 'rightShin');
        }
      } else {
        heldBody.velocity.scale(0.12, heldBody.velocity);
        heldBody.angularVelocity.scale(0.12, heldBody.angularVelocity);
        const spSq = heldBody.velocity.lengthSquared();
        if (spSq > 2.25) {
          heldBody.velocity.scale(1.5 / Math.sqrt(spSq), heldBody.velocity);
        }
        heldBody.wakeUp();
      }
    }

    this.activeGrabs.delete(grabId);
    let stillGrabbed: string | null = null;
    this.activeGrabs.forEach((e, id) => {
      if (e.instance.instanceId === inst.instanceId) stillGrabbed = id;
    });
    inst.grabbedBy = stillGrabbed;
  }

  public removeCharacter(
    inst: PhysicsCharacterInstance,
    scene: THREE.Scene
  ): void {
    Array.from(this.activeGrabs.entries()).forEach(([gid, entry]) => {
      if (entry.instance.instanceId === inst.instanceId) {
        this.endGrab(gid);
      }
    });

    if (inst.constraintsAttached) {
      inst.constraints.forEach((c) => this.world.removeConstraint(c));
      inst.constraintsAttached = false;
    }
    ALL_PART_KEYS.forEach((k) => this.world.removeBody(inst.bodies[k]));

    scene.remove(inst.visualRoot);
    scene.remove(inst.colliderProxyGroup);
    scene.remove(inst.moveRingGroup);
    scene.remove(inst.contactShadow);
    inst.moveRingOuter.geometry.dispose();
    inst.moveRingDisc.geometry.dispose();
    inst.moveRingOuterMat.dispose();
    inst.moveRingDiscMat.dispose();
    inst.contactShadow.geometry.dispose();
    inst.contactShadowMat.dispose();

    if (inst.isFromPool) {
      releasePooledAvatarAsset(inst.modelId);
    } else {
      inst.visualRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const disposeMat = (m: THREE.Material | THREE.Material[] | undefined) => {
            if (!m) return;
            if (Array.isArray(m)) m.forEach((x) => x.dispose());
            else m.dispose();
          };
          disposeMat(obj.material);
          disposeMat(obj.userData.__origMaterial as THREE.Material | THREE.Material[] | undefined);
          disposeMat(obj.userData.__celMaterial as THREE.Material | THREE.Material[] | undefined);
        }
      });
      inst.cleanupUrls.forEach((u) => URL.revokeObjectURL(u));
    }

    ALL_PART_KEYS.forEach((k) => {
      inst.proxies[k].geometry.dispose();
      inst.proxyMats[k].dispose();
    });
  }

  private constrainLimbDir(
    inst: PhysicsCharacterInstance,
    partKey: RagdollPartKey,
    dir: THREE.Vector3
  ): THREE.Vector3 {
    dir.normalize();
    const fwd = inst.avatarForward;
    const right = inst.avatarRight;
    const up = THREE.Object3D.DEFAULT_UP;

    const clampBasis = (
      outAxis: THREE.Vector3,
      minOut: number,
      maxOut: number,
      minFwd: number,
      maxFwd: number,
      minUp: number,
      maxUp: number
    ) => {
      const o = THREE.MathUtils.clamp(dir.dot(outAxis), minOut, maxOut);
      const f = THREE.MathUtils.clamp(dir.dot(fwd), minFwd, maxFwd);
      const u = THREE.MathUtils.clamp(dir.dot(up), minUp, maxUp);
      dir
        .set(0, 0, 0)
        .addScaledVector(outAxis, o)
        .addScaledVector(fwd, f)
        .addScaledVector(up, u);
      if (dir.lengthSq() < 1e-5) dir.copy(outAxis);
      dir.normalize();
    };

    if (partKey === 'leftUpperArm' || partKey === 'rightUpperArm') {
      // Outward points away from torso (left arm: -avatarRight, right arm: +avatarRight)
      _tmpVec.copy(right).multiplyScalar(partKey === 'leftUpperArm' ? -1 : 1);
      clampBasis(_tmpVec, -0.72, 1.0, -0.82, 1.0, -1.0, 0.98);
    } else if (partKey === 'leftLowerArm' || partKey === 'rightLowerArm') {
      const upperDir =
        partKey === 'leftLowerArm'
          ? (inst.posedDirs.leftUpperArm ?? inst.restArmDirL)
          : (inst.posedDirs.rightUpperArm ?? inst.restArmDirR);
      // True anatomical elbow bend reference: forward + slight upward + inward toward chest, perpendicular to upper arm
      const inwardSign = partKey === 'leftLowerArm' ? 1 : -1;
      const bendRef = _tmpVec
        .copy(fwd)
        .addScaledVector(up, 0.32)
        .addScaledVector(right, inwardSign * 0.35);
      bendRef.addScaledVector(upperDir, -bendRef.dot(upperDir));
      if (bendRef.lengthSq() < 1e-4) {
        bendRef.copy(fwd).addScaledVector(upperDir, -fwd.dot(upperDir));
      }
      if (bendRef.lengthSq() > 1e-5) {
        bendRef.normalize();
        const bendDot = dir.dot(bendRef);
        // Prevent only impossible backward hyperextension past straight line (-0.22 tolerance for natural angle)
        if (bendDot < -0.22) {
          dir.addScaledVector(bendRef, -(bendDot + 0.18)).normalize();
        }
      }
      // Prevent folding tighter than ~150° into upper arm mesh
      const along = dir.dot(upperDir);
      if (along < -0.86) {
        dir.addScaledVector(upperDir, -along - 0.86).normalize();
      }
    } else if (partKey === 'leftThigh' || partKey === 'rightThigh') {
      _tmpVec.copy(right).multiplyScalar(partKey === 'leftThigh' ? -1 : 1);
      // Generous hip ROM: kicks forward, wide splits outward, natural backward extension
      clampBasis(_tmpVec, -0.45, 0.96, -0.72, 1.0, -1.0, 0.85);
    } else if (partKey === 'leftShin' || partKey === 'rightShin') {
      const thighDir =
        partKey === 'leftShin'
          ? (inst.posedDirs.leftThigh ?? inst.restThighDirL)
          : (inst.posedDirs.rightThigh ?? inst.restThighDirR);
      // Knee bends ONLY toward -kneeFwd (backward); kneecap points along cross(right, thighDir)
      const kneeFwd = _tmpVec.crossVectors(right, thighDir);
      if (kneeFwd.lengthSq() < 1e-4) kneeFwd.copy(fwd);
      kneeFwd.normalize();

      const sideDot = dir.dot(right);
      if (Math.abs(sideDot) > 0.35) {
        dir.addScaledVector(right, -(sideDot - Math.sign(sideDot) * 0.35)).normalize();
      }
      const fwdDot = dir.dot(kneeFwd);
      if (fwdDot > 0.08) {
        dir.addScaledVector(kneeFwd, -(fwdDot - 0.04)).normalize();
      }
      const along = dir.dot(thighDir);
      if (along < -0.88) {
        dir
          .addScaledVector(thighDir, -along - 0.88)
          .addScaledVector(kneeFwd, -0.15)
          .normalize();
      }
    }
    return dir;
  }

  private applyPoseLimbAim(
    inst: PhysicsCharacterInstance,
    partKey: RagdollPartKey,
    desiredTargetW: THREE.Vector3,
    rotDeltaQ: THREE.Quaternion | null,
    startPartQuat?: THREE.Quaternion
  ): void {
    // Convert world target direction into root-local space so poses rotate cleanly with character
    _tmpRootQuat.copy(inst.visualRoot.quaternion).invert();

    const aimDirection = (
      fromBone: THREE.Object3D | null,
      targetW: THREE.Vector3,
      outLocalDir: THREE.Vector3
    ): boolean => {
      if (!fromBone) return false;
      fromBone.getWorldPosition(_limbOrigin);
      _limbAim.subVectors(targetW, _limbOrigin);
      if (_limbAim.lengthSq() < 1e-5) return false;
      _limbAim.normalize().applyQuaternion(_tmpRootQuat);
      outLocalDir.copy(_limbAim);
      return true;
    };

    if (partKey === 'head' || partKey === 'torso') {
      if (rotDeltaQ && startPartQuat) {
        // Apply wrist twist smoothly on top of starting root-local pose quaternion
        _tmpQuat
          .copy(_tmpRootQuat)
          .multiply(rotDeltaQ)
          .multiply(inst.visualRoot.quaternion)
          .multiply(startPartQuat);
      } else {
        const originBone =
          partKey === 'head'
            ? (inst.bones.chest ?? inst.bones.head)
            : (inst.bones.hips ?? inst.bones.spine ?? inst.bones.chest);
        if (!originBone) return;
        originBone.getWorldPosition(_limbOrigin);
        _limbAim.subVectors(desiredTargetW, _limbOrigin);
        if (_limbAim.lengthSq() <= 0.0004) return;
        _limbAim.normalize().applyQuaternion(_tmpRootQuat);
        _tmpUp.set(0, 1, 0);
        _tmpQuat.setFromUnitVectors(_tmpUp, _limbAim);
      }
      if (partKey === 'head') {
        clampCharRelativeQuat(
          _tmpQuat,
          inst.avatarRight,
          inst.avatarForward,
          1.22, // ±70° yaw
          -0.82, // -47° chin down
          0.74, // +42° chin up
          0.62, // ±35° head tilt
          _tmpDeltaQuat
        );
      } else {
        clampCharRelativeQuat(
          _tmpQuat,
          inst.avatarRight,
          inst.avatarForward,
          0.78, // ±45° waist twist
          -1.45, // -83° bend forward
          1.05, // +60° lean back
          0.65, // ±37° side bend
          _tmpDeltaQuat
        );
      }
      inst.posedQuats[partKey] = (inst.posedQuats[partKey] ?? new THREE.Quaternion()).copy(
        _tmpDeltaQuat
      );
      return;
    }

    if (partKey === 'leftUpperArm' && aimDirection(inst.bones.leftUpperArm, desiredTargetW, _tmpVec)) {
      this.constrainLimbDir(inst, 'leftUpperArm', _tmpVec);
      inst.posedDirs.leftUpperArm = (inst.posedDirs.leftUpperArm ?? new THREE.Vector3()).copy(_tmpVec);
      return;
    }
    if (partKey === 'rightUpperArm' && aimDirection(inst.bones.rightUpperArm, desiredTargetW, _tmpVec)) {
      this.constrainLimbDir(inst, 'rightUpperArm', _tmpVec);
      inst.posedDirs.rightUpperArm = (inst.posedDirs.rightUpperArm ?? new THREE.Vector3()).copy(_tmpVec);
      return;
    }
    if (partKey === 'leftLowerArm') {
      if (inst.bones.leftUpperArm && inst.bones.leftLowerArm) {
        inst.bones.leftUpperArm.getWorldPosition(_limbOrigin);
        _limbAim.subVectors(desiredTargetW, _limbOrigin);
        if (_limbAim.lengthSq() > 0.0005) {
          const dist = _limbAim.length();
          _limbAim.normalize().applyQuaternion(_tmpRootQuat);
          _limbMid
            .copy(_limbAim)
            .addScaledVector(inst.avatarForward, -0.18 * Math.max(0, 0.42 - dist))
            .addScaledVector(THREE.Object3D.DEFAULT_UP, -0.1)
            .normalize();
          this.constrainLimbDir(inst, 'leftUpperArm', _limbMid);
          inst.posedDirs.leftUpperArm = (
            inst.posedDirs.leftUpperArm ?? new THREE.Vector3()
          ).copy(_limbMid);
        }
      }
      if (aimDirection(inst.bones.leftLowerArm, desiredTargetW, _tmpVec)) {
        this.constrainLimbDir(inst, 'leftLowerArm', _tmpVec);
        inst.posedDirs.leftLowerArm = (
          inst.posedDirs.leftLowerArm ?? new THREE.Vector3()
        ).copy(_tmpVec);
      }
      return;
    }
    if (partKey === 'rightLowerArm') {
      if (inst.bones.rightUpperArm && inst.bones.rightLowerArm) {
        inst.bones.rightUpperArm.getWorldPosition(_limbOrigin);
        _limbAim.subVectors(desiredTargetW, _limbOrigin);
        if (_limbAim.lengthSq() > 0.0005) {
          const dist = _limbAim.length();
          _limbAim.normalize().applyQuaternion(_tmpRootQuat);
          _limbMid
            .copy(_limbAim)
            .addScaledVector(inst.avatarForward, -0.18 * Math.max(0, 0.42 - dist))
            .addScaledVector(THREE.Object3D.DEFAULT_UP, -0.1)
            .normalize();
          this.constrainLimbDir(inst, 'rightUpperArm', _limbMid);
          inst.posedDirs.rightUpperArm = (
            inst.posedDirs.rightUpperArm ?? new THREE.Vector3()
          ).copy(_limbMid);
        }
      }
      if (aimDirection(inst.bones.rightLowerArm, desiredTargetW, _tmpVec)) {
        this.constrainLimbDir(inst, 'rightLowerArm', _tmpVec);
        inst.posedDirs.rightLowerArm = (
          inst.posedDirs.rightLowerArm ?? new THREE.Vector3()
        ).copy(_tmpVec);
      }
      return;
    }

    if (partKey === 'leftThigh' && aimDirection(inst.bones.leftUpperLeg, desiredTargetW, _tmpVec)) {
      this.constrainLimbDir(inst, 'leftThigh', _tmpVec);
      inst.posedDirs.leftThigh = (inst.posedDirs.leftThigh ?? new THREE.Vector3()).copy(_tmpVec);
      return;
    }
    if (partKey === 'rightThigh' && aimDirection(inst.bones.rightUpperLeg, desiredTargetW, _tmpVec)) {
      this.constrainLimbDir(inst, 'rightThigh', _tmpVec);
      inst.posedDirs.rightThigh = (inst.posedDirs.rightThigh ?? new THREE.Vector3()).copy(_tmpVec);
      return;
    }
    if (partKey === 'leftShin') {
      if (inst.bones.leftUpperLeg) {
        inst.bones.leftUpperLeg.getWorldPosition(_limbOrigin);
        _limbAim.subVectors(desiredTargetW, _limbOrigin);
        if (_limbAim.lengthSq() > 0.0005) {
          const dist = _limbAim.length();
          _limbAim.normalize().applyQuaternion(_tmpRootQuat);
          // Bend knee gracefully: only push thigh forward if foot pulled close/up toward body
          const bendHint = Math.max(0, 0.65 - dist) * 0.45;
          _limbAim.addScaledVector(inst.avatarForward, bendHint).normalize();
          this.constrainLimbDir(inst, 'leftThigh', _limbAim);
          inst.posedDirs.leftThigh = (
            inst.posedDirs.leftThigh ?? new THREE.Vector3()
          ).copy(_limbAim);
        }
      }
      if (aimDirection(inst.bones.leftLowerLeg, desiredTargetW, _tmpVec)) {
        this.constrainLimbDir(inst, 'leftShin', _tmpVec);
        inst.posedDirs.leftShin = (
          inst.posedDirs.leftShin ?? new THREE.Vector3()
        ).copy(_tmpVec);
      }
      return;
    }
    if (partKey === 'rightShin') {
      if (inst.bones.rightUpperLeg) {
        inst.bones.rightUpperLeg.getWorldPosition(_limbOrigin);
        _limbAim.subVectors(desiredTargetW, _limbOrigin);
        if (_limbAim.lengthSq() > 0.0005) {
          const dist = _limbAim.length();
          _limbAim.normalize().applyQuaternion(_tmpRootQuat);
          const bendHint = Math.max(0, 0.65 - dist) * 0.45;
          _limbAim.addScaledVector(inst.avatarForward, bendHint).normalize();
          this.constrainLimbDir(inst, 'rightThigh', _limbAim);
          inst.posedDirs.rightThigh = (
            inst.posedDirs.rightThigh ?? new THREE.Vector3()
          ).copy(_limbAim);
        }
      }
      if (aimDirection(inst.bones.rightLowerLeg, desiredTargetW, _tmpVec)) {
        this.constrainLimbDir(inst, 'rightShin', _tmpVec);
        inst.posedDirs.rightShin = (
          inst.posedDirs.rightShin ?? new THREE.Vector3()
        ).copy(_tmpVec);
      }
    }
  }

  private getSurfaceHeightUnder(x: number, y: number, z: number): number {
    _rayFrom.set(x, y + 0.18, z);
    _rayTo.set(x, -0.5, z);
    _rayHit.reset();
    this.world.raycastClosest(
      _rayFrom,
      _rayTo,
      { collisionFilterMask: COLLISION_GROUP_ENV, skipBackfaces: true },
      _rayHit
    );
    return _rayHit.hasHit ? Math.max(0, _rayHit.hitPointWorld.y) : 0;
  }

  private resolvePoseEnvironmentCollisions(
    inst: PhysicsCharacterInstance,
    delta: number,
    holdingRoot: boolean
  ): number {
    const pelvis = inst.bodies.pelvis;
    const minOffset = this.getPoseFloorOffset(inst);

    // 1) Strictly respect room-scale polygon & virtual room walls in EVERY mode
    this.clampHorizontalInPlace(pelvis.position, 0.24 * inst.scale, this.currentTheme);

    const testEnvBoxes = (
      cx: number,
      cy: number,
      cz: number,
      radius: number,
      pushOut: THREE.Vector3
    ): boolean => {
      pushOut.set(0, 0, 0);
      let hitAny = false;

      const checkBody = (eb: CANNON.Body) => {
        for (let sIdx = 0; sIdx < eb.shapes.length; sIdx++) {
          const shape = eb.shapes[sIdx];
          if (!(shape instanceof CANNON.Box)) continue;
          const he = shape.halfExtents;
          _boxQuat.set(eb.quaternion.x, eb.quaternion.y, eb.quaternion.z, eb.quaternion.w);
          _boxInvQuat.copy(_boxQuat).invert();
          _boxLocalPt
            .set(cx - eb.position.x, cy - eb.position.y, cz - eb.position.z)
            .applyQuaternion(_boxInvQuat);

          _boxClampedPt.set(
            THREE.MathUtils.clamp(_boxLocalPt.x, -he.x, he.x),
            THREE.MathUtils.clamp(_boxLocalPt.y, -he.y, he.y),
            THREE.MathUtils.clamp(_boxLocalPt.z, -he.z, he.z)
          );
          _boxDelta.subVectors(_boxLocalPt, _boxClampedPt);
          const distSq = _boxDelta.lengthSq();
          if (distSq < radius * radius) {
            if (distSq > 1e-8) {
              const dist = Math.sqrt(distSq);
              _boxDelta.multiplyScalar((radius - dist) / dist);
            } else {
              const penTop = he.y - _boxLocalPt.y;
              const penX = he.x - Math.abs(_boxLocalPt.x);
              const penZ = he.z - Math.abs(_boxLocalPt.z);
              if (penTop < Math.min(penX, penZ) && penTop < 0.25) {
                _boxDelta.set(0, penTop + radius, 0);
              } else if (penX < penZ) {
                _boxDelta.set((_boxLocalPt.x >= 0 ? 1 : -1) * (penX + radius), 0, 0);
              } else {
                _boxDelta.set(0, 0, (_boxLocalPt.z >= 0 ? 1 : -1) * (penZ + radius));
              }
            }
            _boxDelta.applyQuaternion(_boxQuat);
            pushOut.add(_boxDelta);
            hitAny = true;
          }
        }
      };

      for (let e = 0; e < this.envBodies.length; e++) checkBody(this.envBodies[e]);
      this.xrPlaneBodies.forEach((entry) => {
        if (entry.body) checkBody(entry.body);
      });
      this.xrMeshBodies.forEach((entry) => {
        checkBody(entry.body);
      });
      return hitAny;
    };

    const surfaceY = this.getSurfaceHeightUnder(pelvis.position.x, pelvis.position.y, pelvis.position.z);
    const useSurfacePhysics = this.grabBehavior === 'physics';
    const targetLandY = surfaceY + minOffset;

    if (useSurfacePhysics) {
      if (!holdingRoot) {
        if (inst.poseDropping || pelvis.position.y > targetLandY + 0.015) {
          inst.poseDropVelY = Math.max(-7.5, inst.poseDropVelY - 9.81 * delta);
          pelvis.position.y += inst.poseDropVelY * delta;
          if (pelvis.position.y <= targetLandY) {
            pelvis.position.y = targetLandY;
            inst.poseDropping = false;
            inst.poseDropVelY = 0;
          }
        } else {
          pelvis.position.y = targetLandY;
          inst.poseDropping = false;
          inst.poseDropVelY = 0;
        }
      } else if (pelvis.position.y < targetLandY) {
        pelvis.position.y = targetLandY;
      }

      // Resolve OBB collisions for body parts against walls, furniture & Quest MR room surfaces
      const checkKeys: RagdollPartKey[] = [
        'pelvis',
        'torso',
        'head',
        'leftThigh',
        'rightThigh',
        'leftShin',
        'rightShin',
      ];
      for (let ck = 0; ck < checkKeys.length; ck++) {
        const pk = checkKeys[ck];
        const b = inst.bodies[pk];
        const r = Math.max(0.06, inst.partCapsuleRadius[pk] * inst.scale * 0.9);
        if (testEnvBoxes(b.position.x, b.position.y, b.position.z, r, _tmpVecB)) {
          const horizMag = Math.hypot(_tmpVecB.x, _tmpVecB.z);
          if (_tmpVecB.y > horizMag * 0.85 && _tmpVecB.y > 0) {
            pelvis.position.y += _tmpVecB.y;
            inst.poseDropVelY = 0;
          } else {
            pelvis.position.x += _tmpVecB.x;
            pelvis.position.z += _tmpVecB.z;
          }
        }
      }
      this.clampHorizontalInPlace(pelvis.position, 0.24 * inst.scale, this.currentTheme);
    } else {
      if (inst.poseDropping && !holdingRoot) {
        inst.poseDropVelY = Math.max(-7.5, inst.poseDropVelY - 9.81 * delta);
        pelvis.position.y += inst.poseDropVelY * delta;
        if (pelvis.position.y <= targetLandY) {
          pelvis.position.y = targetLandY;
          inst.poseDropping = false;
          inst.poseDropVelY = 0;
        }
      } else if (pelvis.position.y < minOffset) {
        pelvis.position.y = minOffset;
      }
    }

    return surfaceY;
  }

  public step(
    delta: number,
    elapsed: number,
    instances: PhysicsCharacterInstance[],
    playerHeadPos?: THREE.Vector3
  ): void {
    // 1) Process active grabs cleanly BEFORE physics integration
    this.activeGrabs.forEach((grab) => {
      const inst = grab.instance;

      let rotDeltaQ: THREE.Quaternion | null = null;
      if (grab.hasCtrlQuat) {
        _tmpInvParentQ.copy(grab.startCtrlQuat).invert();
        _tmpDeltaQuat.copy(grab.currentCtrlQuat).multiply(_tmpInvParentQ);
        if (2 * Math.acos(Math.min(1, Math.abs(_tmpDeltaQuat.w))) > 0.015) {
          rotDeltaQ = _tmpDeltaQuat;
        }
      }

      if (grab.partKey === 'moveRing') {
        const pelvis = inst.bodies.pelvis;
        const desiredX = grab.targetPos.x - grab.offset.x;
        const desiredZ = grab.targetPos.z - grab.offset.z;
        const clampedXZ = { x: desiredX, z: desiredZ };
        this.clampHorizontalInPlace(clampedXZ, 0.24 * inst.scale, this.currentTheme);

        if (inst.mode === 'sleep') {
          const dx = clampedXZ.x - pelvis.position.x;
          const dz = clampedXZ.z - pelvis.position.z;
          const surfY = this.getSurfaceHeightUnder(clampedXZ.x, Math.max(pelvis.position.y, 1.2), clampedXZ.z);
          const liftY = Math.max(0, surfY + 0.14 - pelvis.position.y);
          for (let p = 0; p < ALL_PART_KEYS.length; p++) {
            const pb = inst.bodies[ALL_PART_KEYS[p]];
            pb.position.x += dx;
            pb.position.y = Math.max(surfY + 0.05, pb.position.y + liftY);
            pb.position.z += dz;
            pb.velocity.set(0, 0, 0);
            pb.angularVelocity.set(0, 0, 0);
          }
        } else {
          const minOff = this.getPoseFloorOffset(inst);
          const surfY = this.getSurfaceHeightUnder(clampedXZ.x, Math.max(pelvis.position.y, 1.4), clampedXZ.z);
          const desiredY =
            this.grabBehavior === 'pin'
              ? Math.max(minOff, grab.targetPos.y - grab.offset.y)
              : surfY + minOff;
          pelvis.position.set(clampedXZ.x, desiredY, clampedXZ.z);
          pelvis.velocity.set(0, 0, 0);
          pelvis.angularVelocity.set(0, 0, 0);
        }
        grab.prevBodyPos.set(pelvis.position.x, pelvis.position.y, pelvis.position.z);
        return;
      }

      const heldKey = grab.partKey;
      const b = inst.bodies[heldKey];
      const desiredX = grab.targetPos.x - grab.offset.x;
      const minY =
        inst.mode !== 'sleep' && heldKey === 'pelvis'
          ? this.getPoseFloorOffset(inst)
          : heldKey === 'pelvis'
            ? 0.10
            : 0.06;
      const desiredY = Math.max(minY, grab.targetPos.y - grab.offset.y);
      const desiredZ = grab.targetPos.z - grab.offset.z;

      if (inst.mode !== 'sleep' && heldKey !== 'pelvis') {
        // Pose Mode Limb/Head/Torso Dragging: aim directly at grab.targetPos so every part moves freely!
        this.applyPoseLimbAim(
          inst,
          heldKey,
          grab.targetPos,
          rotDeltaQ,
          grab.startPartQuat
        );
        grab.prevBodyPos.copy(grab.targetPos);
        return;
      }

      if (inst.mode !== 'sleep' && heldKey === 'pelvis') {
        const clampedXZ = { x: desiredX, z: desiredZ };
        this.clampHorizontalInPlace(clampedXZ, 0.24 * inst.scale, this.currentTheme);
        b.position.set(clampedXZ.x, desiredY, clampedXZ.z);
        b.velocity.set(0, 0, 0);
        b.angularVelocity.set(0, 0, 0);
        if (rotDeltaQ) {
          _tmpQuat.copy(rotDeltaQ).multiply(grab.startPartQuat).normalize();
          inst.poseRootQuat.copy(_tmpQuat);
          b.quaternion.set(_tmpQuat.x, _tmpQuat.y, _tmpQuat.z, _tmpQuat.w);
          const rotMinY = this.getPoseFloorOffset(inst);
          if (b.position.y < rotMinY) b.position.y = rotMinY;
        }
        grab.prevBodyPos.set(b.position.x, b.position.y, b.position.z);
        return;
      }

      if (grab.wasPinMode || this.grabBehavior === 'pin') {
        const dx = desiredX - grab.prevBodyPos.x;
        const dy = desiredY - grab.prevBodyPos.y;
        const dz = desiredZ - grab.prevBodyPos.z;
        b.position.set(desiredX, desiredY, desiredZ);
        b.velocity.set(0, 0, 0);
        b.angularVelocity.set(0, 0, 0);

        if (rotDeltaQ) {
          _tmpQuat.copy(rotDeltaQ).multiply(grab.startPartQuat).normalize();
          b.quaternion.set(_tmpQuat.x, _tmpQuat.y, _tmpQuat.z, _tmpQuat.w);
        }

        if (
          inst.mode === 'sleep' &&
          (heldKey === 'pelvis' || heldKey === 'torso')
        ) {
          for (let p = 0; p < ALL_PART_KEYS.length; p++) {
            const pk = ALL_PART_KEYS[p];
            if (pk !== heldKey && inst.pinnedParts.has(pk)) {
              const pb = inst.bodies[pk];
              pb.position.x += dx;
              pb.position.y = Math.max(0.05, pb.position.y + dy);
              pb.position.z += dz;
            }
          }
        }
        grab.prevBodyPos.set(desiredX, desiredY, desiredZ);
      } else {
        // Sleep Physics Grab Mode: responsive PD velocity + gravity lift + 3D orientation tracking
        const liftMult =
          heldKey === 'pelvis' || heldKey === 'torso' ? 2.1 : 1.3;
        _cannonLiftVec.set(0, b.mass * 9.81 * liftMult, 0);
        b.applyForce(_cannonLiftVec, _cannonZeroVec);
        const vx = THREE.MathUtils.clamp((desiredX - b.position.x) * 24, -12, 12);
        const vy = THREE.MathUtils.clamp((desiredY - b.position.y) * 24, -12, 12);
        const vz = THREE.MathUtils.clamp((desiredZ - b.position.z) * 24, -12, 12);
        b.velocity.set(vx, vy, vz);

        if (rotDeltaQ) {
          _tmpQuat.copy(rotDeltaQ).multiply(grab.startPartQuat);
          _tmpInvParentQ.set(
            b.quaternion.x,
            b.quaternion.y,
            b.quaternion.z,
            b.quaternion.w
          ).invert();
          _tmpQuat.multiply(_tmpInvParentQ);
          if (_tmpQuat.w < 0) _tmpQuat.set(-_tmpQuat.x, -_tmpQuat.y, -_tmpQuat.z, -_tmpQuat.w);
          const angle = 2 * Math.acos(Math.min(1, _tmpQuat.w));
          if (angle > 0.02) {
            const s = Math.sin(angle * 0.5);
            const k = (angle / Math.max(0.001, s)) * 12;
            b.angularVelocity.set(
              THREE.MathUtils.clamp(_tmpQuat.x * k, -10, 10),
              THREE.MathUtils.clamp(_tmpQuat.y * k, -10, 10),
              THREE.MathUtils.clamp(_tmpQuat.z * k, -10, 10)
            );
          } else {
            b.angularVelocity.scale(0.5, b.angularVelocity);
          }
        } else {
          b.angularVelocity.scale(0.6, b.angularVelocity);
        }
        b.wakeUp();
      }
    });

    this.world.step(1 / 60, delta, 3);

    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i];
      if (inst.thrustEnabled) {
        inst.thrustPhase += delta * inst.thrustSpeed * Math.PI * 2 * 1.15;
      }
      const thrustCycle = inst.thrustEnabled ? Math.sin(inst.thrustPhase) : 0;
      const thrustLag = inst.thrustEnabled ? Math.sin(inst.thrustPhase - 0.35) : 0;

      if (inst.mode === 'sleep') {
        // Gentle pelvic thrust force in sleep ragdoll mode when thrust is enabled
        if (inst.thrustEnabled && !inst.grabbedBy) {
          const pb = inst.bodies.pelvis;
          if (pb.type === CANNON.Body.DYNAMIC) {
            _tmpFwdW.copy(inst.avatarForward).applyQuaternion(
              _tmpQuat.set(pb.quaternion.x, pb.quaternion.y, pb.quaternion.z, pb.quaternion.w)
            );
            const fMag = thrustCycle * 65 * inst.scale;
            _cannonLiftVec.set(_tmpFwdW.x * fMag, Math.max(0, thrustCycle) * 45 * inst.scale, _tmpFwdW.z * fMag);
            pb.applyForce(_cannonLiftVec, _cannonZeroVec);
          }
        }

        // Keep all ragdoll bodies inside room-scale boundary
        for (let p = 0; p < ALL_PART_KEYS.length; p++) {
          const b = inst.bodies[ALL_PART_KEYS[p]];
          if (this.clampHorizontalInPlace(b.position, 0.14 * inst.scale, this.currentTheme)) {
            b.velocity.x *= 0.15;
            b.velocity.z *= 0.15;
          }
        }

        const pelvis = inst.bodies.pelvis;
        if (inst.bones.hips) {
          inst.visualRoot.position.set(
            pelvis.position.x - inst.restHipsWorldPos.x * inst.scale,
            pelvis.position.y - inst.restHipsWorldPos.y * inst.scale,
            pelvis.position.z - inst.restHipsWorldPos.z * inst.scale
          );
          inst.visualRoot.quaternion.identity();
          if (inst.restHipsLocalPos) {
            inst.bones.hips.position.copy(inst.restHipsLocalPos);
          }
        } else {
          inst.visualRoot.position.set(
            pelvis.position.x,
            Math.max(0, pelvis.position.y - inst.pelvisOffsetFromFloor * inst.scale),
            pelvis.position.z
          );
          inst.visualRoot.quaternion.set(
            pelvis.quaternion.x,
            pelvis.quaternion.y,
            pelvis.quaternion.z,
            pelvis.quaternion.w
          );
        }
        inst.visualRoot.updateMatrixWorld(true);

        const driveBone = (
          partKey: RagdollPartKey,
          bone: THREE.Object3D | null,
          updateDescendants = false
        ) => {
          if (!bone) return;
          const b = inst.bodies[partKey];
          const restW = inst.restWorldQuats[partKey];
          if (!restW) return;

          // Minimal constraints in ragdoll sleep mode: physics + self-collisions drive natural draping!
          _tmpQuat.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
          _tmpQuat.multiply(restW);

          if (bone.parent) {
            bone.parent.getWorldQuaternion(_tmpParentWorldQ);
            _tmpInvParentQ.copy(_tmpParentWorldQ).invert();
            bone.quaternion.copy(_tmpInvParentQ).multiply(_tmpQuat);
            if (updateDescendants) {
              bone.updateMatrixWorld(true);
            } else {
              bone.updateMatrix();
              bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld, bone.matrix);
            }
          } else {
            bone.quaternion.copy(_tmpQuat);
            bone.updateMatrix();
            bone.matrixWorld.copy(bone.matrix);
          }
        };

        driveBone('pelvis', inst.bones.hips, true);
        driveBone('torso', inst.bones.spine ?? inst.bones.chest, true);
        driveBone('head', inst.bones.head);
        driveBone('leftUpperArm', inst.bones.leftUpperArm);
        driveBone('leftLowerArm', inst.bones.leftLowerArm);
        driveBone('rightUpperArm', inst.bones.rightUpperArm);
        driveBone('rightLowerArm', inst.bones.rightLowerArm);
        driveBone('leftThigh', inst.bones.leftUpperLeg);
        driveBone('leftShin', inst.bones.leftLowerLeg);
        driveBone('rightThigh', inst.bones.rightUpperLeg);
        driveBone('rightShin', inst.bones.rightLowerLeg);

        const chestNode = inst.bones.chest ?? inst.bones.spine;
        if (chestNode) {
          const restBreath = Math.sin(elapsed * 1.15 + i) * 0.0045;
          _tmpAxis.copy(inst.avatarRight);
          _tmpDeltaQuat.setFromAxisAngle(_tmpAxis, restBreath);
          chestNode.quaternion.multiply(_tmpDeltaQuat);
        }
        if (inst.clothBones.length > 0) {
          inst.visualRoot.updateMatrixWorld(true);
        }
      } else {
        // Pose Mode (Stand / Sit / Kneel / All Fours / Recline / Lie Back)
        const pelvis = inst.bodies.pelvis;
        const holdingRoot = Array.from(this.activeGrabs.values()).some(
          (g) => g.instance === inst && (g.partKey === 'pelvis' || g.partKey === 'moveRing')
        );
        this.resolvePoseEnvironmentCollisions(inst, delta, holdingRoot);

        pelvis.velocity.set(0, 0, 0);
        pelvis.angularVelocity.set(0, 0, 0);
        pelvis.quaternion.set(
          inst.poseRootQuat.x,
          inst.poseRootQuat.y,
          inst.poseRootQuat.z,
          inst.poseRootQuat.w
        );

        // Compute pose-appropriate rhythmic thrusting offset (purely visual so physics root stays anchored!)
        _thrustOffsetRoot.set(0, 0, 0);
        if (inst.thrustEnabled) {
          const s = inst.scale;
          if (inst.mode === 'stand') {
            _thrustOffsetRoot
              .addScaledVector(inst.avatarForward, thrustCycle * 0.065 * s)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, -Math.abs(thrustCycle) * 0.015 * s);
          } else if (inst.mode === 'sit') {
            _thrustOffsetRoot
              .addScaledVector(inst.avatarForward, thrustCycle * 0.055 * s)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, Math.max(0, thrustCycle) * 0.032 * s);
          } else if (inst.mode === 'kneel') {
            _thrustOffsetRoot
              .addScaledVector(inst.avatarForward, thrustCycle * 0.072 * s)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, Math.max(0, thrustCycle) * 0.02 * s);
          } else if (inst.mode === 'all_fours') {
            _thrustOffsetRoot
              .addScaledVector(inst.avatarForward, thrustCycle * 0.082 * s)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, Math.sin(inst.thrustPhase * 2) * 0.012 * s);
          } else if (inst.mode === 'recline') {
            _thrustOffsetRoot
              .addScaledVector(inst.avatarForward, thrustCycle * 0.048 * s)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, Math.max(0, thrustCycle) * 0.048 * s);
          } else if (inst.mode === 'lie_back') {
            _thrustOffsetRoot
              .addScaledVector(inst.avatarForward, thrustCycle * 0.024 * s)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, (0.5 + 0.5 * thrustCycle) * 0.068 * s);
          }
        }
        _thrustOffsetW.copy(_thrustOffsetRoot).applyQuaternion(inst.poseRootQuat);

        // Pivot visualRoot cleanly around the pelvis/hips core so core grabs & 3-axis rotations stay centered!
        _tmpVec
          .copy(inst.restHipsWorldPos)
          .multiplyScalar(inst.scale)
          .applyQuaternion(inst.poseRootQuat);
        inst.visualRoot.position.set(
          pelvis.position.x - _tmpVec.x + _thrustOffsetW.x,
          pelvis.position.y - _tmpVec.y + _thrustOffsetW.y,
          pelvis.position.z - _tmpVec.z + _thrustOffsetW.z
        );
        inst.visualRoot.quaternion.copy(inst.poseRootQuat);

        if (inst.bones.hips && inst.restHipsLocalPos) {
          inst.bones.hips.position.copy(inst.restHipsLocalPos);
        }

        inst.visualRoot.updateMatrixWorld(true);
        _tmpRootQuat.copy(inst.visualRoot.quaternion);
        const lerpAlpha = Math.min(1, delta * 12);

        const poseBoneWorld = (
          bone: THREE.Object3D | null,
          partKey: RagdollPartKey,
          deltaRootQ: THREE.Quaternion,
          updateDescendants = false
        ) => {
          if (!bone) return;
          const restW = inst.restWorldQuats[partKey];
          if (!restW) return;

          _tmpQuat.copy(_tmpRootQuat).multiply(deltaRootQ).multiply(restW);
          if (bone.parent) {
            bone.parent.getWorldQuaternion(_tmpParentWorldQ);
            _tmpInvParentQ.copy(_tmpParentWorldQ).invert();
            _tmpQuat.premultiply(_tmpInvParentQ);
            bone.quaternion.slerp(_tmpQuat, lerpAlpha);
            if (updateDescendants) {
              bone.updateMatrixWorld(true);
            } else {
              bone.updateMatrix();
              bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld, bone.matrix);
            }
          } else {
            bone.quaternion.slerp(_tmpQuat, lerpAlpha);
            bone.updateMatrix();
            bone.matrixWorld.copy(bone.matrix);
          }
        };

        const breath = Math.sin(elapsed * 1.25 + i * 1.1);
        const sway = Math.sin(elapsed * 0.55 + i * 0.6);

        if (inst.thrustEnabled) {
          _tmpAxis.copy(inst.avatarRight);
          _tmpDeltaQuat.setFromAxisAngle(_tmpAxis, thrustLag * 0.14);
        } else {
          _tmpDeltaQuat.identity();
        }
        poseBoneWorld(inst.bones.hips, 'pelvis', _tmpDeltaQuat, true);

        // Pose-specific torso angle (+pitch leans back, -pitch bends forward around avatarRight)
        const baseTorsoPitch =
          inst.mode === 'sit'
            ? -0.04
            : inst.mode === 'kneel'
              ? -0.03
              : inst.mode === 'all_fours'
                ? -1.36
                : inst.mode === 'recline'
                  ? 0.62
                  : inst.mode === 'lie_back'
                    ? 1.46
                    : 0.01;
        const thrustCounterTorso = inst.thrustEnabled ? -thrustLag * 0.08 : 0;

        if (inst.posedQuats.torso) {
          _tmpAxis.copy(inst.avatarRight);
          _tmpQuat.setFromAxisAngle(_tmpAxis, breath * 0.006 + thrustCounterTorso);
          _tmpDeltaQuat.copy(inst.posedQuats.torso).multiply(_tmpQuat);
        } else {
          _tmpAxis.copy(inst.avatarRight);
          _tmpDeltaQuat.setFromAxisAngle(
            _tmpAxis,
            baseTorsoPitch + breath * 0.007 + thrustCounterTorso
          );
          if (inst.mode !== 'all_fours' && inst.mode !== 'lie_back') {
            _tmpQuat.setFromAxisAngle(inst.avatarForward, sway * 0.006);
            _tmpDeltaQuat.premultiply(_tmpQuat);
          }
        }
        poseBoneWorld(inst.bones.spine ?? inst.bones.chest, 'torso', _tmpDeltaQuat, true);

        // Head look (when not overridden by lookAtPlayer gaze tracking right after limbs)
        if (!inst.lookAtPlayer) {
          const baseHeadPitch =
            inst.mode === 'all_fours'
              ? 1.15
              : inst.mode === 'recline'
                ? -0.42
                : inst.mode === 'lie_back'
                  ? -0.22
                  : 0.0;
          if (inst.posedQuats.head) {
            _tmpAxis.copy(inst.avatarRight);
            _tmpQuat.setFromAxisAngle(_tmpAxis, breath * 0.005);
            _tmpDeltaQuat.copy(inst.posedQuats.head).multiply(_tmpQuat);
          } else {
            _tmpAxis.copy(inst.avatarRight);
            _tmpDeltaQuat.setFromAxisAngle(
              _tmpAxis,
              baseHeadPitch + breath * 0.008 + Math.sin(elapsed * 0.4 + 1.2) * 0.01
            );
            _tmpQuat.setFromAxisAngle(
              THREE.Object3D.DEFAULT_UP,
              Math.sin(elapsed * 0.5 + i) * 0.035
            );
            _tmpDeltaQuat.premultiply(_tmpQuat);
          }
          poseBoneWorld(inst.bones.head, 'head', _tmpDeltaQuat);
        }

        const applyLimbSide = (
          side: -1 | 1, // -1 = left, +1 = right
          upperKey: RagdollPartKey,
          lowerKey: RagdollPartKey,
          upperBone: THREE.Object3D | null,
          lowerBone: THREE.Object3D | null,
          restUpper: THREE.Vector3,
          restLower: THREE.Vector3,
          thighKey: RagdollPartKey,
          shinKey: RagdollPartKey,
          thighBone: THREE.Object3D | null,
          shinBone: THREE.Object3D | null,
          restThigh: THREE.Vector3,
          restShin: THREE.Vector3
        ) => {
          // Upper Arm
          if (inst.posedDirs[upperKey]) {
            _tmpTargetDir.copy(inst.posedDirs[upperKey]!);
          } else if (inst.mode === 'all_fours') {
            _tmpTargetDir
              .set(0, -0.98, 0)
              .addScaledVector(inst.avatarForward, 0.14)
              .addScaledVector(inst.avatarRight, side * 0.10)
              .normalize();
          } else if (inst.mode === 'recline') {
            _tmpTargetDir
              .set(0, -0.76, 0)
              .addScaledVector(inst.avatarForward, -0.52)
              .addScaledVector(inst.avatarRight, side * 0.38)
              .normalize();
          } else if (inst.mode === 'lie_back') {
            _tmpTargetDir
              .set(0, -0.16, 0)
              .addScaledVector(inst.avatarForward, -0.84)
              .addScaledVector(inst.avatarRight, side * 0.50)
              .normalize();
          } else if (inst.mode === 'kneel') {
            _tmpTargetDir
              .set(0, -0.92, 0)
              .addScaledVector(inst.avatarForward, 0.16)
              .addScaledVector(inst.avatarRight, side * 0.18)
              .normalize();
          } else {
            _tmpTargetDir
              .set(0, -0.94, 0)
              .addScaledVector(inst.avatarRight, side * (0.22 + breath * 0.005))
              .addScaledVector(
                inst.avatarForward,
                (inst.mode === 'sit' ? 0.26 : 0.1) + (side < 0 ? sway : -sway) * 0.01
              )
              .normalize();
          }
          _tmpDeltaQuat.setFromUnitVectors(restUpper, _tmpTargetDir);
          poseBoneWorld(upperBone, upperKey, _tmpDeltaQuat);

          // Forearm
          if (inst.posedDirs[lowerKey]) {
            _tmpTargetDir2.copy(inst.posedDirs[lowerKey]!);
          } else if (inst.mode === 'all_fours') {
            _tmpTargetDir2
              .set(0, -0.98, 0)
              .addScaledVector(inst.avatarForward, 0.16)
              .addScaledVector(inst.avatarRight, side * 0.06)
              .normalize();
          } else if (inst.mode === 'recline') {
            _tmpTargetDir2
              .set(0, -0.92, 0)
              .addScaledVector(inst.avatarForward, -0.34)
              .addScaledVector(inst.avatarRight, side * 0.14)
              .normalize();
          } else if (inst.mode === 'lie_back') {
            _tmpTargetDir2
              .set(0, 0.06, 0)
              .addScaledVector(inst.avatarForward, -0.76)
              .addScaledVector(inst.avatarRight, side * 0.62)
              .normalize();
          } else if (inst.mode === 'kneel') {
            _tmpTargetDir2
              .set(0, -0.64, 0)
              .addScaledVector(inst.avatarForward, 0.72)
              .addScaledVector(inst.avatarRight, -side * 0.14)
              .normalize();
          } else {
            _tmpTargetDir2
              .set(0, -0.82, 0)
              .addScaledVector(
                inst.avatarForward,
                (inst.mode === 'sit' ? 0.56 : 0.24) + breath * 0.008
              )
              .addScaledVector(inst.avatarRight, side * 0.1)
              .normalize();
          }
          _tmpDeltaQuat.setFromUnitVectors(restLower, _tmpTargetDir2);
          poseBoneWorld(lowerBone, lowerKey, _tmpDeltaQuat);

          // Thigh
          if (inst.posedDirs[thighKey]) {
            _tmpTargetDir.copy(inst.posedDirs[thighKey]!);
            _tmpDeltaQuat.setFromUnitVectors(restThigh, _tmpTargetDir);
            poseBoneWorld(thighBone, thighKey, _tmpDeltaQuat);
          } else if (inst.mode === 'sit') {
            _tmpTargetDir
              .copy(inst.avatarForward)
              .multiplyScalar(0.96)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, -0.18)
              .addScaledVector(inst.avatarRight, side * 0.12)
              .normalize();
            _tmpDeltaQuat.setFromUnitVectors(restThigh, _tmpTargetDir);
            poseBoneWorld(thighBone, thighKey, _tmpDeltaQuat);
          } else if (inst.mode === 'kneel') {
            _tmpTargetDir
              .set(0, -0.95, 0)
              .addScaledVector(inst.avatarForward, 0.22)
              .addScaledVector(inst.avatarRight, side * 0.14)
              .normalize();
            _tmpDeltaQuat.setFromUnitVectors(restThigh, _tmpTargetDir);
            poseBoneWorld(thighBone, thighKey, _tmpDeltaQuat);
          } else if (inst.mode === 'all_fours') {
            _tmpTargetDir
              .set(0, -0.95, 0)
              .addScaledVector(inst.avatarForward, -0.18)
              .addScaledVector(inst.avatarRight, side * 0.12)
              .normalize();
            _tmpDeltaQuat.setFromUnitVectors(restThigh, _tmpTargetDir);
            poseBoneWorld(thighBone, thighKey, _tmpDeltaQuat);
          } else if (inst.mode === 'recline') {
            _tmpTargetDir
              .copy(inst.avatarForward)
              .multiplyScalar(0.95)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, 0.18)
              .addScaledVector(inst.avatarRight, side * 0.18)
              .normalize();
            _tmpDeltaQuat.setFromUnitVectors(restThigh, _tmpTargetDir);
            poseBoneWorld(thighBone, thighKey, _tmpDeltaQuat);
          } else if (inst.mode === 'lie_back') {
            _tmpTargetDir
              .copy(inst.avatarForward)
              .multiplyScalar(0.98)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, -0.05)
              .addScaledVector(inst.avatarRight, side * 0.14)
              .normalize();
            _tmpDeltaQuat.setFromUnitVectors(restThigh, _tmpTargetDir);
            poseBoneWorld(thighBone, thighKey, _tmpDeltaQuat);
          } else {
            _tmpDeltaQuat.identity();
            poseBoneWorld(thighBone, thighKey, _tmpDeltaQuat);
          }

          // Shin
          if (inst.posedDirs[shinKey]) {
            _tmpDeltaQuat.setFromUnitVectors(restShin, inst.posedDirs[shinKey]!);
            poseBoneWorld(shinBone, shinKey, _tmpDeltaQuat);
          } else if (inst.mode === 'sit') {
            _tmpTargetDir
              .set(0, -1, 0)
              .addScaledVector(inst.avatarForward, -0.06)
              .normalize();
            _tmpDeltaQuat.setFromUnitVectors(restShin, _tmpTargetDir);
            poseBoneWorld(shinBone, shinKey, _tmpDeltaQuat);
          } else if (inst.mode === 'kneel') {
            _tmpTargetDir
              .copy(inst.avatarForward)
              .multiplyScalar(-0.96)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, -0.22)
              .normalize();
            _tmpDeltaQuat.setFromUnitVectors(restShin, _tmpTargetDir);
            poseBoneWorld(shinBone, shinKey, _tmpDeltaQuat);
          } else if (inst.mode === 'all_fours') {
            _tmpTargetDir
              .copy(inst.avatarForward)
              .multiplyScalar(-0.97)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, -0.14)
              .normalize();
            _tmpDeltaQuat.setFromUnitVectors(restShin, _tmpTargetDir);
            poseBoneWorld(shinBone, shinKey, _tmpDeltaQuat);
          } else if (inst.mode === 'recline') {
            _tmpTargetDir
              .copy(inst.avatarForward)
              .multiplyScalar(0.82)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, -0.54)
              .addScaledVector(inst.avatarRight, side * 0.12)
              .normalize();
            _tmpDeltaQuat.setFromUnitVectors(restShin, _tmpTargetDir);
            poseBoneWorld(shinBone, shinKey, _tmpDeltaQuat);
          } else if (inst.mode === 'lie_back') {
            _tmpTargetDir
              .copy(inst.avatarForward)
              .multiplyScalar(0.99)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, -0.06)
              .addScaledVector(inst.avatarRight, side * 0.10)
              .normalize();
            _tmpDeltaQuat.setFromUnitVectors(restShin, _tmpTargetDir);
            poseBoneWorld(shinBone, shinKey, _tmpDeltaQuat);
          } else {
            _tmpDeltaQuat.identity();
            poseBoneWorld(shinBone, shinKey, _tmpDeltaQuat);
          }
        };

        applyLimbSide(
          -1,
          'leftUpperArm',
          'leftLowerArm',
          inst.bones.leftUpperArm,
          inst.bones.leftLowerArm,
          inst.restArmDirL,
          inst.restForearmDirL,
          'leftThigh',
          'leftShin',
          inst.bones.leftUpperLeg,
          inst.bones.leftLowerLeg,
          inst.restThighDirL,
          inst.restShinDirL
        );
        applyLimbSide(
          1,
          'rightUpperArm',
          'rightLowerArm',
          inst.bones.rightUpperArm,
          inst.bones.rightLowerArm,
          inst.restArmDirR,
          inst.restForearmDirR,
          'rightThigh',
          'rightShin',
          inst.bones.rightUpperLeg,
          inst.bones.rightLowerLeg,
          inst.restThighDirR,
          inst.restShinDirR
        );
      }

      // Optional Head-Follow Gaze: smoothly turn head to stare at the player (anatomically clamped!)
      const isGrabbingThisHead = Array.from(this.activeGrabs.values()).some(
        (g) => g.instance === inst && g.partKey === 'head'
      );
      if (inst.lookAtPlayer && playerHeadPos && inst.bones.head && !isGrabbingThisHead) {
        inst.visualRoot.updateMatrixWorld(true);
        const headBone = inst.bones.head;
        const torsoNode = inst.bones.chest ?? inst.bones.spine ?? inst.bones.hips;
        const restTorsoW = inst.restWorldQuats.torso ?? inst.restWorldQuats.pelvis;
        const restHeadW = inst.restWorldQuats.head;

        if (restHeadW) {
          headBone.getWorldPosition(_tmpVec);
          _tmpVecB.subVectors(playerHeadPos, _tmpVec);
          if (_tmpVecB.lengthSq() > 0.0025) {
            _tmpVecB.normalize();
            if (torsoNode && restTorsoW) {
              torsoNode.getWorldQuaternion(_tmpParentWorldQ);
              _tmpInvParentQ.copy(restTorsoW).invert();
              _tmpQuat.copy(_tmpParentWorldQ).multiply(_tmpInvParentQ);
            } else {
              _tmpQuat.copy(inst.visualRoot.quaternion);
            }
            _tmpRightW.copy(inst.avatarRight).applyQuaternion(_tmpQuat).normalize();
            _tmpUpW.copy(THREE.Object3D.DEFAULT_UP).applyQuaternion(_tmpQuat).normalize();
            _tmpFwdW.copy(inst.avatarForward).applyQuaternion(_tmpQuat).normalize();

            const dotR = _tmpVecB.dot(_tmpRightW);
            const dotU = _tmpVecB.dot(_tmpUpW);
            const dotF = _tmpVecB.dot(_tmpFwdW);
            const yaw = THREE.MathUtils.clamp(Math.atan2(dotR, dotF), -1.18, 1.18);
            const horiz = Math.hypot(dotR, dotF);
            const pitch = THREE.MathUtils.clamp(Math.atan2(dotU, horiz), -0.68, 0.72);

            _tmpTargetDir
              .set(0, 0, 0)
              .addScaledVector(_tmpFwdW, Math.cos(pitch) * Math.cos(yaw))
              .addScaledVector(_tmpRightW, Math.cos(pitch) * Math.sin(yaw))
              .addScaledVector(_tmpUpW, Math.sin(pitch))
              .normalize();

            _tmpNegFwd.copy(_tmpFwdW).negate();
            _lookMatRest.makeBasis(_tmpRightW, _tmpUpW, _tmpNegFwd);

            _tmpTargetDir2.crossVectors(_tmpTargetDir, _tmpUpW);
            if (_tmpTargetDir2.lengthSq() < 1e-4) {
              _tmpTargetDir2.copy(_tmpRightW);
            } else {
              _tmpTargetDir2.normalize();
            }
            _tmpAxis.crossVectors(_tmpTargetDir2, _tmpTargetDir).normalize();
            _tmpNegFwd.copy(_tmpTargetDir).negate();
            _lookMatTarget.makeBasis(_tmpTargetDir2, _tmpAxis, _tmpNegFwd);

            _lookMatRest.transpose();
            _lookMatTarget.multiply(_lookMatRest);
            _lookDeltaQ.setFromRotationMatrix(_lookMatTarget);

            _tmpDeltaQuat.copy(_lookDeltaQ).multiply(_tmpQuat).multiply(restHeadW);
            if (headBone.parent) {
              headBone.parent.getWorldQuaternion(_tmpParentWorldQ);
              _tmpInvParentQ.copy(_tmpParentWorldQ).invert();
              _tmpDeltaQuat.premultiply(_tmpInvParentQ);
            }
            headBone.quaternion.slerp(_tmpDeltaQuat, Math.min(1, delta * 7.5));
            headBone.updateMatrixWorld(true);
          }
        }
      }

      if (inst.mode !== 'sleep') {
        // Sync kinematic limb collider proxies to posed bones
        inst.visualRoot.updateMatrixWorld(true);
        const syncBodyToBone = (
          partKey: RagdollPartKey,
          bone: THREE.Object3D | null
        ) => {
          if (!bone) return;
          bone.getWorldPosition(_tmpVec);
          bone.getWorldQuaternion(_tmpQuat);
          const b = inst.bodies[partKey];
          if (partKey !== 'pelvis') {
            b.position.set(_tmpVec.x, _tmpVec.y, _tmpVec.z);
            b.velocity.set(0, 0, 0);
          }
          const restW = inst.restWorldQuats[partKey];
          if (restW) {
            _tmpInvParentQ.copy(restW).invert();
            _tmpQuat.multiply(_tmpInvParentQ);
            b.quaternion.set(_tmpQuat.x, _tmpQuat.y, _tmpQuat.z, _tmpQuat.w);
          }
        };
        syncBodyToBone('torso', inst.bones.spine ?? inst.bones.chest);
        syncBodyToBone('head', inst.bones.head);
        syncBodyToBone('leftUpperArm', inst.bones.leftUpperArm);
        syncBodyToBone('leftLowerArm', inst.bones.leftLowerArm);
        syncBodyToBone('rightUpperArm', inst.bones.rightUpperArm);
        syncBodyToBone('rightLowerArm', inst.bones.rightLowerArm);
        syncBodyToBone('leftThigh', inst.bones.leftUpperLeg);
        syncBodyToBone('leftShin', inst.bones.leftLowerLeg);
        syncBodyToBone('rightThigh', inst.bones.rightUpperLeg);
        syncBodyToBone('rightShin', inst.bones.rightLowerLeg);
      }

      // 2) Clamp extreme ragdoll velocities & prevent floor tunneling
      for (let p = 0; p < ALL_PART_KEYS.length; p++) {
        const b = inst.bodies[ALL_PART_KEYS[p]];
        if (b.type === CANNON.Body.DYNAMIC) {
          const speedSq = b.velocity.lengthSquared();
          if (speedSq > 56.25) {
            b.velocity.scale(7.5 / Math.sqrt(speedSq), b.velocity);
          }
          if (b.position.y < 0.04) {
            b.position.y = 0.04;
            if (b.velocity.y < 0) b.velocity.y *= -0.05;
          }
        }
      }

      // 3) Underdamped 2nd-order Spring Physics for Hair, Clothing, Boob & Ass Jiggle (Bones + Toggle/Mesh Shaders)
      if (inst.clothBones.length > 0 && delta > 0.0001) {
        const dt = Math.min(delta, 0.033);
        const subDt = dt * 0.5;
        const pPosPelv = inst.bodies.pelvis.position;
        const charFloorY = this.getSurfaceHeightUnder(pPosPelv.x, pPosPelv.y, pPosPelv.z);
        if (inst.mode === 'sleep') {
          const pbq = inst.bodies.pelvis.quaternion;
          _tmpQuat.set(pbq.x, pbq.y, pbq.z, pbq.w);
          _tmpFwdW.copy(inst.avatarForward).applyQuaternion(_tmpQuat);
        } else {
          _tmpFwdW.copy(inst.avatarForward).applyQuaternion(inst.poseRootQuat);
        }
        const thrustImpulseB = inst.thrustEnabled
          ? Math.cos(inst.thrustPhase) * inst.thrustSpeed
          : 0;

        for (let c = 0; c < inst.clothBones.length; c++) {
          const cb = inst.clothBones[c];
          if (!cb.bone.parent) continue;

          cb.bone.getWorldPosition(_clothCurPos);
          cb.bone.parent.getWorldQuaternion(_tmpParentWorldQ);
          _clothRestW.copy(cb.localHangDir).applyQuaternion(_tmpParentWorldQ);
          const targetLen = cb.boneLen * inst.scale;
          _clothRestTipW.copy(_clothCurPos).addScaledVector(_clothRestW, targetLen);

          // Initialize or re-anchor tip if teleported abnormally far
          if (cb.tipPosW.distanceToSquared(_clothCurPos) > Math.max(0.4, targetLen * 6) ** 2) {
            cb.tipPosW.copy(_clothRestTipW);
            cb.tipVelW.set(0, 0, 0);
          }

          const isHairOrCloth = cb.kind === 'hair' || cb.kind === 'cloth';
          const breezeX = isHairOrCloth ? Math.sin(elapsed * 1.55 + c * 0.65) * 0.24 : 0;
          const breezeZ = isHairOrCloth ? Math.cos(elapsed * 1.25 + c * 0.85) * 0.24 : 0;

          for (let sub = 0; sub < 2; sub++) {
            _clothAccel
              .subVectors(_clothRestTipW, cb.tipPosW)
              .multiplyScalar(cb.stiffness)
              .addScaledVector(THREE.Object3D.DEFAULT_UP, -9.81 * cb.gravityScale)
              .addScaledVector(cb.tipVelW, -cb.damping);
            _clothAccel.x += breezeX;
            _clothAccel.z += breezeZ;

            if (thrustImpulseB !== 0 && (cb.kind === 'boob' || cb.kind === 'ass')) {
              const signF = cb.kind === 'boob' ? -4.2 : 3.6;
              _clothAccel.addScaledVector(_tmpFwdW, thrustImpulseB * signF);
              _clothAccel.y -= Math.abs(Math.sin(inst.thrustPhase)) * 1.9;
            }

            cb.tipVelW.addScaledVector(_clothAccel, subDt);
            if (cb.tipVelW.lengthSq() > 20.25) {
              cb.tipVelW.normalize().multiplyScalar(4.5);
            }
            cb.tipPosW.addScaledVector(cb.tipVelW, subDt);

            // Soft-body sphere & floor collision pushout so hair & skirts drape naturally over head/arms/torso/thighs/floor
            if (isHairOrCloth) {
              for (let ck = 0; ck < CLOTH_COLLIDE_KEYS.length; ck++) {
                const colKey = CLOTH_COLLIDE_KEYS[ck];
                const colBody = inst.bodies[colKey];
                _clothColCenter.set(
                  colBody.position.x,
                  colBody.position.y,
                  colBody.position.z
                );
                const minR =
                  (colKey === 'head'
                    ? 0.112
                    : colKey === 'torso'
                      ? 0.145
                      : colKey === 'pelvis'
                        ? 0.13
                        : colKey === 'leftUpperArm' || colKey === 'rightUpperArm'
                          ? 0.068
                          : 0.095) * inst.scale;
                const distSq = cb.tipPosW.distanceToSquared(_clothColCenter);
                if (distSq > 1e-6 && distSq < minR * minR) {
                  const dist = Math.sqrt(distSq);
                  _clothPush
                    .subVectors(cb.tipPosW, _clothColCenter)
                    .multiplyScalar((minR - dist) / dist);
                  cb.tipPosW.add(_clothPush);
                  cb.tipVelW.multiplyScalar(0.8);
                }
              }
              if (cb.tipPosW.y < charFloorY + 0.025) {
                cb.tipPosW.y = charFloorY + 0.025;
                if (cb.tipVelW.y < 0) cb.tipVelW.y = 0;
              }
            }

            _clothDesiredW.subVectors(cb.tipPosW, _clothCurPos);
            if (_clothDesiredW.lengthSq() > 1e-6) {
              _clothDesiredW.normalize();
              cb.tipPosW.copy(_clothCurPos).addScaledVector(_clothDesiredW, targetLen);
            } else {
              _clothDesiredW.copy(_clothRestW);
              cb.tipPosW.copy(_clothRestTipW);
            }
          }

          _tmpInvParentQ.copy(_tmpParentWorldQ).invert();
          _clothDesiredL.copy(_clothDesiredW).applyQuaternion(_tmpInvParentQ);
          if (_clothDesiredL.lengthSq() > 1e-5) {
            _clothDesiredL.normalize();
            _clothSwingQ.setFromUnitVectors(cb.localHangDir, _clothDesiredL);
            const halfAngle = Math.acos(Math.min(1, Math.abs(_clothSwingQ.w)));
            if (halfAngle * 2 > cb.maxAngle) {
              const t = cb.maxAngle / Math.max(0.0001, halfAngle * 2);
              _clothSwingQ.slerp(_tmpDeltaQuat.identity(), 1 - t);
            }
            _clothTargetQ.copy(_clothSwingQ).multiply(cb.restLocalQuat);
            cb.bone.quaternion.copy(_clothTargetQ);
            // Parent-before-child ordering guarantees O(1) world matrix update without recursive tree walks
            cb.bone.updateMatrix();
            cb.bone.matrixWorld.multiplyMatrices(
              cb.bone.parent.matrixWorld,
              cb.bone.matrix
            );
          }
        }
      }

      // 3b) Update automatic toggle/mesh-level Hair, Cloth, Boob & Butt Soft-Body Shader Springs
      const pelvisPos = inst.bodies.pelvis.position;
      const groundY = this.getSurfaceHeightUnder(pelvisPos.x, pelvisPos.y, pelvisPos.z);

      if (inst.bones.head) {
        inst.bones.head.getWorldPosition(_sbStepHeadW);
      } else {
        _sbStepHeadW.set(inst.bodies.head.position.x, inst.bodies.head.position.y, inst.bodies.head.position.z);
      }
      const chestBone = inst.bones.chest ?? inst.bones.spine;
      if (chestBone) {
        chestBone.getWorldPosition(_sbStepChestW);
        chestBone.getWorldQuaternion(_sbStepChestQ);
      } else {
        _sbStepChestW.set(inst.bodies.torso.position.x, inst.bodies.torso.position.y, inst.bodies.torso.position.z);
        const tbq = inst.bodies.torso.quaternion;
        _sbStepChestQ.set(tbq.x, tbq.y, tbq.z, tbq.w);
      }
      if (inst.bones.hips) {
        inst.bones.hips.getWorldPosition(_sbStepPelvisW);
        inst.bones.hips.getWorldQuaternion(_sbStepPelvisQ);
      } else {
        _sbStepPelvisW.set(pelvisPos.x, pelvisPos.y, pelvisPos.z);
        const pbq = inst.bodies.pelvis.quaternion;
        _sbStepPelvisQ.set(pbq.x, pbq.y, pbq.z, pbq.w);
      }
      this.getPartWorldSegment(inst, 'leftThigh', _sbLTTop, _sbLTBot);
      this.getPartWorldSegment(inst, 'rightThigh', _sbRTTop, _sbRTBot);

      stepSoftBodyPhysics(
        inst.softBodyState,
        inst.softPhysUniforms,
        _sbStepHeadW,
        _sbStepChestW,
        _sbStepPelvisW,
        _sbStepChestQ,
        _sbStepPelvisQ,
        _sbLTTop,
        _sbLTBot,
        _sbRTTop,
        _sbRTBot,
        inst.avatarForward,
        inst.avatarRight,
        inst.scale,
        groundY,
        inst.thrustEnabled,
        inst.thrustPhase,
        inst.thrustSpeed,
        delta,
        elapsed
      );

      // 4) Run VRM spring/expression update first, then apply lifelike blinking & facial expressions cleanly
      if (inst.vrm) {
        inst.vrm.update(delta);
      }
      this.stepLifelikeExpressions(inst, delta, elapsed);
      const heightFade = Math.max(
        0,
        Math.min(1, 1 - (pelvisPos.y - groundY - 0.15) * 0.45)
      );
      inst.contactShadow.position.set(pelvisPos.x, groundY + 0.005, pelvisPos.z);
      inst.contactShadow.scale.setScalar(
        (0.92 + (1 - heightFade) * 0.4) * inst.scale
      );
      inst.contactShadowMat.opacity = 0.08 + heightFade * 0.46;

      // Sync floor Move Ring cleanly on supporting surface underneath character
      inst.moveRingGroup.position.set(pelvisPos.x, groundY + 0.014, pelvisPos.z);
      inst.moveRingGroup.scale.setScalar(Math.max(0.55, inst.scale));
      if (inst.mode === 'sleep') {
        const pbq = inst.bodies.pelvis.quaternion;
        _tmpQuat.set(pbq.x, pbq.y, pbq.z, pbq.w);
        _tmpFwdW.copy(inst.avatarForward).applyQuaternion(_tmpQuat);
      } else {
        _tmpFwdW.copy(inst.avatarForward).applyQuaternion(inst.poseRootQuat);
      }
      inst.moveRingGroup.rotation.set(0, Math.atan2(_tmpFwdW.x, _tmpFwdW.z), 0);

      // Sync every highlight & grab collider proxy directly to actual rendered bone segments
      inst.visualRoot.updateMatrixWorld(true);
      for (let p = 0; p < ALL_PART_KEYS.length; p++) {
        const k = ALL_PART_KEYS[p];
        const proxy = inst.proxies[k];
        this.getPartWorldSegment(inst, k, _segA, _segB);
        proxy.position.lerpVectors(_segA, _segB, 0.5);
        proxy.scale.setScalar(inst.scale);
        if (k === 'head') {
          if (inst.bones.head) {
            inst.bones.head.getWorldQuaternion(_tmpQuat);
            proxy.quaternion.copy(_tmpQuat);
          } else {
            const b = inst.bodies.head;
            proxy.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
          }
        } else {
          _limbAim.subVectors(_segB, _segA);
          if (_limbAim.lengthSq() > 1e-6) {
            _limbAim.normalize();
            proxy.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, _limbAim);
          } else {
            const b = inst.bodies[k];
            proxy.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
          }
        }
      }
    }
  }

  private stepLifelikeExpressions(
    inst: PhysicsCharacterInstance,
    delta: number,
    elapsed: number
  ): void {
    const life = inst.life;
    inst.grabReaction = Math.max(0, inst.grabReaction - delta * 0.85);

    const isSleeping = inst.mode === 'sleep';
    if (inst.nextBlinkAt < 0) {
      inst.nextBlinkAt = elapsed + 1.4 + Math.random() * 2.2;
    }

    // Eyes closed in sleep mode; natural single non-overlapping blink curve when awake
    if (isSleeping) {
      inst.blinkClosing = false;
      inst.blinkVal = Math.min(0.95, inst.blinkVal + delta * 10);
    } else if (inst.blinkClosing) {
      inst.blinkVal = Math.min(0.95, inst.blinkVal + delta * 14);
      if (inst.blinkVal >= 0.94) {
        inst.blinkClosing = false;
        inst.nextBlinkAt =
          elapsed + (inst.doubleBlinkQueued ? 0.14 : 2.8 + Math.random() * 3.2);
        inst.doubleBlinkQueued = !inst.doubleBlinkQueued && Math.random() < 0.2;
      }
    } else if (elapsed >= inst.nextBlinkAt) {
      inst.blinkClosing = true;
    } else if (inst.blinkVal > 0) {
      inst.blinkVal = Math.max(0, inst.blinkVal - delta * 9);
    }

    // Subtle eye look saccades when awake & not staring at player; centered when sleeping or looking at player
    if (isSleeping || inst.lookAtPlayer) {
      inst.saccadeTargetYaw = 0;
      inst.saccadeTargetPitch = 0;
    } else if (elapsed >= inst.nextSaccadeAt) {
      inst.nextSaccadeAt = elapsed + 1.4 + Math.random() * 2.4;
      inst.saccadeTargetYaw = (Math.random() - 0.5) * 0.11;
      inst.saccadeTargetPitch = (Math.random() - 0.5) * 0.06;
    }
    if (inst.bones.leftEye && life.restLeftEyeQ) {
      _tmpEuler.set(inst.saccadeTargetPitch, inst.saccadeTargetYaw, 0);
      _tmpQuat.setFromEuler(_tmpEuler).multiply(life.restLeftEyeQ);
      inst.bones.leftEye.quaternion.slerp(_tmpQuat, Math.min(1, delta * 9));
    }
    if (inst.bones.rightEye && life.restRightEyeQ) {
      _tmpEuler.set(inst.saccadeTargetPitch, inst.saccadeTargetYaw, 0);
      _tmpQuat.setFromEuler(_tmpEuler).multiply(life.restRightEyeQ);
      inst.bones.rightEye.quaternion.slerp(_tmpQuat, Math.min(1, delta * 9));
    }

    // Check if the user manually enabled a mood expression toggle so we never clash
    let hasManualMoodOverride = false;
    for (let i = 0; i < life.manualConflictToggles.length; i++) {
      const t = life.manualConflictToggles[i];
      if (t.active && t.value > 0.12) {
        hasManualMoodOverride = true;
        break;
      }
    }

    const applyChannel = (ch: LifelikeChannel, animWeight: number) => {
      let userBase = 0;
      for (let i = 0; i < ch.toggleItems.length; i++) {
        if (ch.toggleItems[i].value > userBase) {
          userBase = ch.toggleItems[i].value;
        }
      }
      const finalW = Math.max(userBase, Math.max(0, Math.min(1, animWeight)));
      for (let i = 0; i < ch.bindings.length; i++) {
        const b = ch.bindings[i];
        if (b.mesh.morphTargetInfluences) {
          b.mesh.morphTargetInfluences[b.index] = finalW;
        }
      }
      if (inst.vrm?.expressionManager) {
        for (let i = 0; i < ch.vrmExprNames.length; i++) {
          inst.vrm.expressionManager.setValue(ch.vrmExprNames[i], finalW);
        }
      }
    };

    // Use strictly the single non-overlapping blink closed state (never stack sleepy/smile/relaxed on closed eyelids)
    const blinkCombined = isSleeping ? 0.95 : inst.blinkVal;
    applyChannel(life.blink, blinkCombined);

    if (!hasManualMoodOverride) {
      const openFactor = isSleeping ? 0 : Math.max(0, 1 - blinkCombined * 0.95);
      const smilePulse = (0.12 + Math.max(0, Math.sin(elapsed * 0.42)) * 0.14) * openFactor;
      const relaxPulse = (0.14 + Math.max(0, Math.cos(elapsed * 0.35)) * 0.12) * openFactor;
      const blushW = inst.grabReaction * 0.38;
      const surpW =
        !isSleeping && inst.grabReaction > 0.55
          ? (inst.grabReaction - 0.55) * 0.7 * openFactor
          : 0;

      applyChannel(life.smile, smilePulse);
      applyChannel(life.relaxed, relaxPulse);
      applyChannel(life.blush, blushW);
      applyChannel(life.surprised, surpW);
      applyChannel(life.sleepy, 0);
    }
  }
}

function isPointInPolygon(
  x: number,
  z: number,
  poly: { x: number; z: number }[]
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const zi = poly[i].z;
    const xj = poly[j].x;
    const zj = poly[j].z;
    const intersect =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function minDistToPolygonEdges(
  x: number,
  z: number,
  poly: { x: number; z: number }[]
): number {
  let minD = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const ax = poly[j].x;
    const az = poly[j].z;
    const bx = poly[i].x;
    const bz = poly[i].z;
    const dx = bx - ax;
    const dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    const t =
      lenSq > 1e-8
        ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lenSq))
        : 0;
    const px = ax + t * dx;
    const pz = az + t * dz;
    const d = Math.hypot(x - px, z - pz);
    if (d < minD) minD = d;
  }
  return minD;
}

function extractMappedBones(root: THREE.Group, vrm: VRM | null): MappedBones {
  if (vrm?.humanoid) {
    const getVrmBone = (name: VRMHumanBoneName): THREE.Object3D | null =>
      vrm.humanoid.getNormalizedBoneNode(name) ??
      vrm.humanoid.getRawBoneNode(name) ??
      null;

    return {
      hips: getVrmBone('hips'),
      spine: getVrmBone('spine'),
      chest: getVrmBone('chest'),
      head: getVrmBone('head'),
      leftEye: getVrmBone('leftEye'),
      rightEye: getVrmBone('rightEye'),
      leftUpperArm: getVrmBone('leftUpperArm'),
      leftLowerArm: getVrmBone('leftLowerArm'),
      leftHand: getVrmBone('leftHand'),
      rightUpperArm: getVrmBone('rightUpperArm'),
      rightLowerArm: getVrmBone('rightLowerArm'),
      rightHand: getVrmBone('rightHand'),
      leftUpperLeg: getVrmBone('leftUpperLeg'),
      leftLowerLeg: getVrmBone('leftLowerLeg'),
      leftFoot: getVrmBone('leftFoot'),
      rightUpperLeg: getVrmBone('rightUpperLeg'),
      rightLowerLeg: getVrmBone('rightLowerLeg'),
      rightFoot: getVrmBone('rightFoot'),
    };
  }

  const allBones: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if ((obj as THREE.Bone).isBone || obj.type === 'Bone') {
      allBones.push(obj);
    }
  });

  const used = new Set<THREE.Object3D>();
  const findUniqueBone = (
    pattern: RegExp,
    exclude?: RegExp
  ): THREE.Object3D | null => {
    const match = allBones.find(
      (b) => !used.has(b) && pattern.test(b.name) && (!exclude || !exclude.test(b.name))
    );
    if (match) used.add(match);
    return match ?? null;
  };

  const hips = findUniqueBone(/(mixamorig:)?(hips|pelvis)\b/i);
  const chest = findUniqueBone(/upperchest|spine2|chest/i);
  const spine = findUniqueBone(/(mixamorig:)?spine\b/i, /spine2/i);
  const head = findUniqueBone(/(mixamorig:)?head\b/i, /headband|headset|top|end/i);
  const leftEye = findUniqueBone(/(left.*eye|eye[._-]?l\b)/i, /lash|brow|lid|highlight/i);
  const rightEye = findUniqueBone(/(right.*eye|eye[._-]?r\b)/i, /lash|brow|lid|highlight/i);

  const leftLowerArm = findUniqueBone(
    /(left.*(fore.?arm|lower.?arm|elbow)|(?:fore.?arm|lower.?arm)[._-]?l\b)/i,
    /upper|shoulder|hand|wrist/i
  );
  const leftUpperArm = findUniqueBone(
    /(left.*(upper.?arm|arm)|upper.?arm[._-]?l\b)/i,
    /lower|fore.?arm|elbow|hand|wrist/i
  );
  const leftHand = findUniqueBone(
    /(left.*(hand|wrist)|(?:hand|wrist)[._-]?l\b)/i,
    /finger|thumb|index|middle|ring|pinky/i
  );
  const rightLowerArm = findUniqueBone(
    /(right.*(fore.?arm|lower.?arm|elbow)|(?:fore.?arm|lower.?arm)[._-]?r\b)/i,
    /upper|shoulder|hand|wrist/i
  );
  const rightUpperArm = findUniqueBone(
    /(right.*(upper.?arm|arm)|upper.?arm[._-]?r\b)/i,
    /lower|fore.?arm|elbow|hand|wrist/i
  );
  const rightHand = findUniqueBone(
    /(right.*(hand|wrist)|(?:hand|wrist)[._-]?r\b)/i,
    /finger|thumb|index|middle|ring|pinky/i
  );

  const leftLowerLeg = findUniqueBone(
    /(left.*(lower.?leg|shin|calf|knee)|(?:lower.?leg|shin|calf)[._-]?l\b)/i,
    /upper|up.?leg|thigh|foot|ankle|toe/i
  );
  const leftUpperLeg = findUniqueBone(
    /(left.*(up.?leg|upper.?leg|thigh)|(?:up.?leg|upper.?leg|thigh)[._-]?l\b)/i,
    /lower|shin|calf|knee|foot|ankle|toe/i
  );
  const leftFoot = findUniqueBone(
    /(left.*(foot|ankle)|(?:foot|ankle)[._-]?l\b)/i,
    /toe/i
  );
  const rightLowerLeg = findUniqueBone(
    /(right.*(lower.?leg|shin|calf|knee)|(?:lower.?leg|shin|calf)[._-]?r\b)/i,
    /upper|up.?leg|thigh|foot|ankle|toe/i
  );
  const rightUpperLeg = findUniqueBone(
    /(right.*(up.?leg|upper.?leg|thigh)|(?:up.?leg|upper.?leg|thigh)[._-]?r\b)/i,
    /lower|shin|calf|knee|foot|ankle|toe/i
  );
  const rightFoot = findUniqueBone(
    /(right.*(foot|ankle)|(?:foot|ankle)[._-]?r\b)/i,
    /toe/i
  );

  return {
    hips,
    spine,
    chest,
    head,
    leftEye,
    rightEye,
    leftUpperArm,
    leftLowerArm,
    leftHand,
    rightUpperArm,
    rightLowerArm,
    rightHand,
    leftUpperLeg,
    leftLowerLeg,
    leftFoot,
    rightUpperLeg,
    rightLowerLeg,
    rightFoot,
  };
}

function extractSecondaryClothBones(
  root: THREE.Group,
  mapped: MappedBones,
  vrm: VRM | null,
  physBoneNames?: string[],
  meshRoleMap?: Map<THREE.Mesh, MeshPhysicsRole>,
  avatarForward?: THREE.Vector3
): SecondaryClothBone[] {
  const excluded = new Set<THREE.Object3D>();
  Object.values(mapped).forEach((b) => {
    if (b) excluded.add(b);
  });

  const vrmMgr = vrm?.springBoneManager as
    | { joints?: Set<{ bone?: THREE.Object3D }> }
    | undefined;
  if (vrmMgr?.joints) {
    vrmMgr.joints.forEach((j) => {
      if (j.bone) excluded.add(j.bone);
    });
  }

  const physBoneRoots = new Set<string>(
    (physBoneNames ?? []).map((n) => n.toLowerCase().trim())
  );

  // Mark all descendants of Unity PhysBone/DynamicBone root names so complete chains simulate
  const markedPhysNodes = new Set<THREE.Object3D>();
  if (physBoneRoots.size > 0) {
    root.traverse((obj) => {
      if (physBoneRoots.has(obj.name.toLowerCase().trim())) {
        obj.traverse((sub) => {
          if ((sub as THREE.Bone).isBone || sub.type === 'Bone') {
            markedPhysNodes.add(sub);
          }
        });
      }
    });
  }

  // Also discover non-structural secondary bones skinned to Hair/Cloth toggle meshes & geometry groups
  const skinDiscoveredBones = new Map<THREE.Object3D, SecondaryClothKind>();
  if (meshRoleMap) {
    discoverExtraSkinPhysicsBones(meshRoleMap, mapped, excluded, skinDiscoveredBones);
  }

  const boobPattern =
    /breast|bust|oppai|boob|mune|chichi|pec|tit|munya|(?:^|[._-])chest[._-]?(?:l|r|left|right)|(?:l|r|left|right)[._-]?chest(?:$|[._-])/i;
  const assPattern =
    /butt|ass\b|glute|oshiri|siri|shiri|booty|rump|cheek.*(?:butt|ass|hip)|(?:^|[._-])(?:hip|pelvis)[._-]?(?:l|r|left|right)|(?:l|r|left|right)[._-]?(?:hip|pelvis)(?:$|[._-])/i;
  const hairPattern =
    /hair|bang|twin|pony|braid|ahoge|lock|strand|pigtail|wig|maegami|ushiro|yoko|kami/i;
  const clothPattern =
    /skirt|dress|coat|cape|cloth|ribbon|tie|scarf|sleeve|frill|lace|apron|hem|hood|sash|jacket|sweater|hoodie|tassel|bow|tail|ear|kemono|wing|belt|strap|spring|pendulum|chain|sway|flutter|puff|fur|phys|jiggle/i;

  const ignoreStructural =
    /^(?:root|armature|mixamorig:)?(?:hips|pelvis|spine\d*|chest|upper_?chest|neck|head|clavicle(?:[._-]?[lr])?|shoulder(?:[._-]?[lr])?|upper_?arm(?:[._-]?[lr])?|lower_?arm(?:[._-]?[lr])?|fore_?arm(?:[._-]?[lr])?|hand(?:[._-]?[lr])?|wrist(?:[._-]?[lr])?|upper_?leg(?:[._-]?[lr])?|lower_?leg(?:[._-]?[lr])?|thigh(?:[._-]?[lr])?|shin(?:[._-]?[lr])?|calf(?:[._-]?[lr])?|foot(?:[._-]?[lr])?|ankle(?:[._-]?[lr])?)$/i;
  const ignoreFacialAndDigits =
    /(?:_end$|eye|lash|brow|pupil|lid|iris|jaw|tongue|lip|teeth|mouth|nose|thumb|index|middle|ring|little|pinky|finger|toe|heel|sole|ball)/i;

  root.updateMatrixWorld(true);
  const candidates: {
    bone: THREE.Object3D;
    kind: SecondaryClothKind;
    priority: number;
    depth: number;
  }[] = [];
  const pPos = new THREE.Vector3();
  const cPos = new THREE.Vector3();
  const parPos = new THREE.Vector3();
  const pWorldQ = new THREE.Quaternion();
  const invParentQ = new THREE.Quaternion();

  const walkClothTree = (obj: THREE.Object3D, depth: number) => {
    if (
      ((obj as THREE.Bone).isBone || obj.type === 'Bone') &&
      !excluded.has(obj) &&
      obj.parent
    ) {
      const nm = obj.name || '';
      if (
        !ignoreStructural.test(nm) &&
        !ignoreFacialAndDigits.test(nm) &&
        !(/cheek/i.test(nm) && !/butt|ass|glute|hip/i.test(nm))
      ) {
        const isExplicitPhys = markedPhysNodes.has(obj);
        const skinKind = skinDiscoveredBones.get(obj);
        let kind: SecondaryClothKind | null = null;
        if (boobPattern.test(nm)) kind = 'boob';
        else if (assPattern.test(nm)) kind = 'ass';
        else if (hairPattern.test(nm)) kind = 'hair';
        else if (clothPattern.test(nm)) kind = 'cloth';
        else if (skinKind) kind = skinKind;
        else if (isExplicitPhys) kind = 'cloth';

        if (kind) {
          const priority =
            kind === 'boob' || kind === 'ass'
              ? 0
              : isExplicitPhys || skinKind
                ? 1
                : 2;
          candidates.push({ bone: obj, kind, priority, depth });
        }
      }
    }
    for (let k = 0; k < obj.children.length; k++) {
      walkClothTree(obj.children[k], depth + 1);
    }
  };
  walkClothTree(root, 0);

  // Prioritize boob/ass jiggle & explicit PhysBone/mesh-discovered chains when capping to 240 bones,
  // then sort selected bones by hierarchy depth so parents always update before children in O(1)!
  candidates.sort((a, b) => a.priority - b.priority || a.depth - b.depth);
  const selectedCandidates = candidates.slice(0, 240);
  selectedCandidates.sort((a, b) => a.depth - b.depth);

  const fwdFallback = avatarForward ?? new THREE.Vector3(0, 0, 1);
  const results: SecondaryClothBone[] = [];
  for (let i = 0; i < selectedCandidates.length; i++) {
    const { bone: obj, kind } = selectedCandidates[i];
    if (!obj.parent) continue;

    obj.getWorldPosition(pPos);
    const childBone = obj.children.find(
      (ch) => (ch as THREE.Bone).isBone || ch.type === 'Bone'
    );

    const dirW = new THREE.Vector3();
    let boneLen = 0.12;
    if (childBone) {
      childBone.getWorldPosition(cPos);
      const dist = cPos.distanceTo(pPos);
      if (dist <= 1e-4) continue;
      dirW.subVectors(cPos, pPos).divideScalar(dist);
      boneLen = Math.max(0.05, Math.min(0.28, dist));
    } else {
      obj.parent.getWorldPosition(parPos);
      if (pPos.distanceToSquared(parPos) > 1e-6) {
        dirW.subVectors(pPos, parPos).normalize();
        if ((kind === 'boob' || kind === 'ass') && Math.abs(dirW.y) > 0.82) {
          dirW
            .addScaledVector(fwdFallback, kind === 'boob' ? 0.85 : -0.85)
            .normalize();
        }
      } else if (kind === 'boob' || kind === 'ass') {
        dirW.copy(fwdFallback).multiplyScalar(kind === 'boob' ? 1 : -1);
      } else {
        dirW.set(0, -1, 0);
      }
    }

    obj.parent.getWorldQuaternion(pWorldQ);
    invParentQ.copy(pWorldQ).invert();
    const localHangDir = dirW.clone().applyQuaternion(invParentQ).normalize();

    const params =
      kind === 'boob'
        ? { stiffness: 145, damping: 4.9, maxAngle: 0.34, gravityScale: 0.16 }
        : kind === 'ass'
          ? { stiffness: 165, damping: 5.5, maxAngle: 0.28, gravityScale: 0.14 }
          : kind === 'hair'
            ? { stiffness: 44, damping: 3.8, maxAngle: 1.32, gravityScale: 0.92 }
            : { stiffness: 52, damping: 4.1, maxAngle: 1.24, gravityScale: 0.85 };

    results.push({
      bone: obj,
      restLocalQuat: obj.quaternion.clone(),
      localHangDir,
      tipPosW: pPos.clone().addScaledVector(dirW, boneLen),
      tipVelW: new THREE.Vector3(),
      boneLen,
      stiffness: params.stiffness,
      damping: params.damping,
      maxAngle: params.maxAngle,
      gravityScale: params.gravityScale,
      kind,
    });
  }

  return results;
}

function extractLifelikeExpressions(
  blendshapesById: Map<string, BlendshapeBinding[]>,
  toggles: ModelToggleItem[],
  vrm: VRM | null,
  bones: MappedBones
): LifelikeExpressions {
  const makeEmpty = (): LifelikeChannel => ({
    bindings: [],
    vrmExprNames: [],
    toggleItems: [],
  });

  const blink = makeEmpty();
  const winkFallback = makeEmpty();
  const smile = makeEmpty();
  const relaxed = makeEmpty();
  const blush = makeEmpty();
  const surprised = makeEmpty();
  const sleepy = makeEmpty();
  const manualConflictToggles: ModelToggleItem[] = [];

  const toggleByShapeName = new Map<string, ModelToggleItem>();
  for (const t of toggles) {
    if (t.category === 'expressions' || t.kind === 'expression' || t.kind === 'blendshape') {
      toggleByShapeName.set(t.targetName.toLowerCase(), t);
      if (/angry|sad|sorrow|cry|tear|pout|frown|shock|ahegao|wink/i.test(t.targetName)) {
        manualConflictToggles.push(t);
      }
    }
  }

  const pushMatch = (ch: LifelikeChannel, key: string, list: BlendshapeBinding[]) => {
    for (const b of list) ch.bindings.push(b);
    const t = toggleByShapeName.get(key.toLowerCase());
    if (t && !ch.toggleItems.includes(t)) ch.toggleItems.push(t);
  };

  // Pick strictly ONE non-overlapping blink target so additive morphs never multiply eyelid displacement 2x–3x!
  const blinkCombinedCands: { key: string; bindings: BlendshapeBinding[]; score: number }[] = [];
  const blinkLeftCands: { key: string; bindings: BlendshapeBinding[]; score: number }[] = [];
  const blinkRightCands: { key: string; bindings: BlendshapeBinding[]; score: number }[] = [];

  const scoreBlinkKey = (lk: string): number => {
    if (/(?:lower|half|small|wide|open|look|pupil|iris|highlight|brow)/i.test(lk)) return -1;
    if (/^vrc\.?blink$/.test(lk)) return 100;
    if (/^blink$/.test(lk)) return 95;
    if (/^(?:eye_?blink|eyeblink|fcl_eye_close|mabataki|まばたき|閉じ目|目閉じ)$/.test(lk)) return 90;
    if (/^vrc\.?blink[._-]?(?:left|right|l|r)$/.test(lk)) return 85;
    if (/^blink[._-]?(?:left|right|l|r)$/.test(lk)) return 80;
    if (/(?:^|[._\s-])(?:vrc\.?blink(?:[._-]?(?:left|right|l|r))?|blink(?:[._-]?(?:left|right|l|r))?|eye[._-]?blink(?:[._-]?(?:left|right|l|r))?|eyeblink(?:[._-]?(?:left|right|l|r))?|eye[._-]?close(?:d)?(?:[._-]?(?:left|right|l|r))?|eyes[._-]?close(?:d)?|close[._-]?eyes?(?:[._-]?(?:l|r))?|fcl_eye_close(?:_[lr])?|mabataki|まばたき|閉じ目|目閉じ|両目閉じ|瞳閉じ)(?:$|[._\s-])/.test(lk)) {
      return 60;
    }
    return -1;
  };

  blendshapesById.forEach((bindings) => {
    const k = bindings[0]?.key || '';
    const lk = k.toLowerCase().trim();
    const bScore = scoreBlinkKey(lk);
    if (bScore >= 0) {
      if (/(?:left|[._-]l$)/i.test(lk)) {
        blinkLeftCands.push({ key: k, bindings, score: bScore });
      } else if (/(?:right|[._-]r$)/i.test(lk)) {
        blinkRightCands.push({ key: k, bindings, score: bScore });
      } else {
        blinkCombinedCands.push({ key: k, bindings, score: bScore });
      }
    } else if (
      !/(?:half|brow)/i.test(lk) &&
      /(?:^|[._\s-])(?:wink(?:[._-]?(?:left|right|l|r))?|ウィンク)/i.test(lk)
    ) {
      pushMatch(winkFallback, k, bindings);
    } else if (/(?:smile|happy|joy|fun|fcl_all_joy|fcl_mth_fun|mouth[._-]?smile|niko|笑顔|にっこり)/i.test(lk)) {
      pushMatch(smile, k, bindings);
    } else if (/(?:relaxed|calm|soft|gentle|neutral[._-]?smile)/i.test(lk)) {
      pushMatch(relaxed, k, bindings);
    } else if (/blush|shy|tereru|cheek[._-]?red|赤面|照れ/i.test(lk)) {
      pushMatch(blush, k, bindings);
    } else if (/(?:surprised|shock|odoroki|fcl_all_surprised|驚き)/i.test(lk)) {
      pushMatch(surprised, k, bindings);
    } else if (/sleepy|drowsy|jiito|half[._-]?lid|眠い|ジト目/i.test(lk)) {
      pushMatch(sleepy, k, bindings);
    }
  });

  if (vrm?.expressionManager) {
    let vrmHasCombinedBlink = false;
    let vrmHasLeft = false;
    let vrmHasRight = false;
    vrm.expressionManager.expressions.forEach((expr) => {
      const len = expr.expressionName.toLowerCase();
      if (len === 'blink') vrmHasCombinedBlink = true;
    });
    vrm.expressionManager.expressions.forEach((expr) => {
      const en = expr.expressionName;
      const len = en.toLowerCase();
      const t = toggleByShapeName.get(len);
      if (len === 'blink') {
        blink.vrmExprNames.push(en);
        if (t && !blink.toggleItems.includes(t)) blink.toggleItems.push(t);
      } else if (
        !vrmHasCombinedBlink &&
        !vrmHasLeft &&
        (len === 'blinkleft' || len === 'blink_l')
      ) {
        vrmHasLeft = true;
        blink.vrmExprNames.push(en);
        if (t && !blink.toggleItems.includes(t)) blink.toggleItems.push(t);
      } else if (
        !vrmHasCombinedBlink &&
        !vrmHasRight &&
        (len === 'blinkright' || len === 'blink_r')
      ) {
        vrmHasRight = true;
        blink.vrmExprNames.push(en);
        if (t && !blink.toggleItems.includes(t)) blink.toggleItems.push(t);
      } else if (len === 'happy' || len === 'joy' || len === 'fun') {
        smile.vrmExprNames.push(en);
        if (t && !smile.toggleItems.includes(t)) smile.toggleItems.push(t);
      } else if (len === 'relaxed') {
        relaxed.vrmExprNames.push(en);
        if (t && !relaxed.toggleItems.includes(t)) relaxed.toggleItems.push(t);
      } else if (len === 'surprised') {
        surprised.vrmExprNames.push(en);
        if (t && !surprised.toggleItems.includes(t)) surprised.toggleItems.push(t);
      }
    });
  }

  // Only drive raw blink morph bindings if VRM ExpressionManager isn't already driving them!
  if (blink.vrmExprNames.length === 0) {
    if (blinkCombinedCands.length > 0) {
      blinkCombinedCands.sort((a, b) => b.score - a.score);
      const best = blinkCombinedCands[0];
      pushMatch(blink, best.key, best.bindings);
    } else {
      if (blinkLeftCands.length > 0) {
        blinkLeftCands.sort((a, b) => b.score - a.score);
        pushMatch(blink, blinkLeftCands[0].key, blinkLeftCands[0].bindings);
      }
      if (blinkRightCands.length > 0) {
        blinkRightCands.sort((a, b) => b.score - a.score);
        pushMatch(blink, blinkRightCands[0].key, blinkRightCands[0].bindings);
      }
      if (blink.bindings.length === 0 && winkFallback.bindings.length > 0) {
        blink.bindings.push(...winkFallback.bindings);
        blink.toggleItems.push(...winkFallback.toggleItems);
      }
    }
  }

  return {
    blink,
    smile,
    relaxed,
    blush,
    surprised,
    sleepy,
    manualConflictToggles,
    restLeftEyeQ: bones.leftEye ? bones.leftEye.quaternion.clone() : null,
    restRightEyeQ: bones.rightEye ? bones.rightEye.quaternion.clone() : null,
  };
}
