import * as THREE from 'three';

export interface AnchorPinTarget {
  id: string;
  getWorldPose(outPos: THREE.Vector3, outQuat: THREE.Quaternion): void;
  applyWorldDelta(deltaPos: THREE.Vector3, deltaQuat: THREE.Quaternion): void;
}

export interface AnchorCorrection {
  apply: boolean;
  deltaPos: THREE.Vector3;
  deltaQuat: THREE.Quaternion;
}

interface Pin {
  target: AnchorPinTarget;
  anchor: XRAnchor | null;
  pending: boolean;
  localPos: THREE.Vector3;
  localQuat: THREE.Quaternion;
  lostFrames: number;
}

const _aPos = new THREE.Vector3();
const _aQuat = new THREE.Quaternion();
const _cPos = new THREE.Vector3();
const _cQuat = new THREE.Quaternion();
const _wantPos = new THREE.Vector3();
const _wantQuat = new THREE.Quaternion();
const _matrix = new THREE.Matrix4();
const _scale = new THREE.Vector3();

export function computeAnchorCorrection(
  currentPos: THREE.Vector3,
  currentQuat: THREE.Quaternion,
  wantPos: THREE.Vector3,
  wantQuat: THREE.Quaternion,
  positionDeadband = 0.004,
  rotationDeadband = 0.004,
  maxStepMeters = 0.05
): AnchorCorrection {
  const deltaPos = wantPos.clone().sub(currentPos);
  const deltaQuat = wantQuat.clone().multiply(currentQuat.clone().invert());
  const dist = deltaPos.length();
  const angle = 2 * Math.acos(Math.min(1, Math.abs(deltaQuat.w)));
  if (dist < positionDeadband && angle < rotationDeadband) {
    return { apply: false, deltaPos, deltaQuat };
  }
  if (dist > maxStepMeters) deltaPos.multiplyScalar(maxStepMeters / dist);
  return { apply: true, deltaPos, deltaQuat };
}

export function sessionHasAnchors(session: XRSession | null | undefined): boolean {
  const features = (session as XRSession & { enabledFeatures?: readonly string[] } | null)
    ?.enabledFeatures;
  return !!features && features.includes('anchors') && typeof XRRigidTransform !== 'undefined';
}

export class MrAnchorPinning {
  private readonly pins = new Map<string, Pin>();
  private anchorsGranted = false;
  public positionDeadband = 0.004;
  public rotationDeadband = 0.004;
  public maxStepMeters = 0.05;

  public onSessionStart(session: XRSession): void {
    this.anchorsGranted = sessionHasAnchors(session);
  }

  public onSessionEnd(): void {
    for (const pin of this.pins.values()) pin.anchor?.delete();
    this.pins.clear();
    this.anchorsGranted = false;
  }

  public get supported(): boolean {
    return this.anchorsGranted;
  }

  public pin(frame: XRFrame, refSpace: XRReferenceSpace, target: AnchorPinTarget): void {
    this.unpin(target.id);
    const pin: Pin = {
      target,
      anchor: null,
      pending: false,
      localPos: new THREE.Vector3(),
      localQuat: new THREE.Quaternion(),
      lostFrames: 0,
    };
    this.pins.set(target.id, pin);
    const createAnchor = (
      frame as XRFrame & {
        createAnchor?: (
          pose: XRRigidTransform,
          space: XRSpace
        ) => Promise<XRAnchor | undefined>;
      }
    ).createAnchor;
    if (!this.anchorsGranted || typeof createAnchor !== 'function') return;

    target.getWorldPose(_cPos, _cQuat);
    const pose = new XRRigidTransform(
      { x: _cPos.x, y: _cPos.y, z: _cPos.z },
      { x: _cQuat.x, y: _cQuat.y, z: _cQuat.z, w: _cQuat.w }
    );
    pin.pending = true;
    createAnchor.call(frame, pose, refSpace).then(
      (anchor) => {
        if (this.pins.get(target.id) !== pin) {
          anchor?.delete();
          return;
        }
        pin.pending = false;
        if (!anchor) return;
        pin.anchor = anchor;
        pin.localPos.set(0, 0, 0);
        pin.localQuat.identity();
      },
      () => {
        pin.pending = false;
      }
    );
  }

  public unpin(id: string): void {
    const pin = this.pins.get(id);
    if (!pin) return;
    pin.anchor?.delete();
    this.pins.delete(id);
  }

  public update(frame: XRFrame, refSpace: XRReferenceSpace): void {
    if (!this.anchorsGranted) return;
    const tracked = frame.trackedAnchors;
    for (const pin of this.pins.values()) {
      const anchor = pin.anchor;
      if (!anchor) continue;
      if (tracked && !tracked.has(anchor)) {
        pin.lostFrames++;
        continue;
      }
      pin.lostFrames = 0;
      const pose = frame.getPose(anchor.anchorSpace, refSpace);
      if (!pose) continue;

      _matrix.fromArray(pose.transform.matrix as unknown as number[]);
      _matrix.decompose(_aPos, _aQuat, _scale);
      _wantPos.copy(pin.localPos).applyQuaternion(_aQuat).add(_aPos);
      _wantQuat.copy(_aQuat).multiply(pin.localQuat);
      pin.target.getWorldPose(_cPos, _cQuat);

      const correction = computeAnchorCorrection(
        _cPos,
        _cQuat,
        _wantPos,
        _wantQuat,
        this.positionDeadband,
        this.rotationDeadband,
        this.maxStepMeters
      );
      if (!correction.apply) continue;
      pin.target.applyWorldDelta(correction.deltaPos, correction.deltaQuat);
    }
  }
}
