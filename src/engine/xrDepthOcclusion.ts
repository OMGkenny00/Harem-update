import * as THREE from 'three';

export const XR_DEPTH_SENSING_FEATURE = 'depth-sensing';

export type XrDepthSensingInit = {
  usagePreference: Array<'cpu-optimized' | 'gpu-optimized'>;
  dataFormatPreference: Array<'luminance-alpha' | 'float32'>;
};

export type XrSessionInitWithDepth = XRSessionInit & {
  depthSensing?: XrDepthSensingInit;
};

export const QUEST_DEPTH_SENSING_INIT: XrDepthSensingInit = {
  usagePreference: ['gpu-optimized', 'cpu-optimized'],
  dataFormatPreference: ['luminance-alpha', 'float32'],
};

const BASE_OPTIONAL_FEATURES = [
  'bounded-floor',
  'local-floor',
  'plane-detection',
  'mesh-detection',
  'hand-tracking',
  'hit-test',
] as const;

export const XR_ANCHORS_FEATURE = 'anchors';
export const XR_LIGHT_ESTIMATION_FEATURE = 'light-estimation';

export function buildXrSessionInit(enableDepthSensing = true): XrSessionInitWithDepth {
  const optionalFeatures: string[] = [...BASE_OPTIONAL_FEATURES];
  if (enableDepthSensing) {
    optionalFeatures.push(XR_DEPTH_SENSING_FEATURE, XR_ANCHORS_FEATURE, XR_LIGHT_ESTIMATION_FEATURE);
    return {
      optionalFeatures,
      depthSensing: { ...QUEST_DEPTH_SENSING_INIT },
    };
  }
  return { optionalFeatures };
}

export function isXrPermissionError(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name ?? '';
  return name === 'NotAllowedError' || name === 'SecurityError';
}

export async function requestXrSessionWithDepthFallback(
  requestSession: (mode: XRSessionMode, init: XRSessionInit) => Promise<XRSession>,
  mode: XRSessionMode,
  enableDepthSensing = mode === 'immersive-ar'
): Promise<{ session: XRSession; depthSensingRequested: boolean }> {
  if (!enableDepthSensing) {
    const session = await requestSession(mode, buildXrSessionInit(false));
    return { session, depthSensingRequested: false };
  }
  try {
    const session = await requestSession(mode, buildXrSessionInit(true));
    return { session, depthSensingRequested: true };
  } catch (err) {
    if (isXrPermissionError(err)) throw err;
    const session = await requestSession(mode, buildXrSessionInit(false));
    return { session, depthSensingRequested: false };
  }
}

/**
 * Three.js writes real-world depth through a full-screen occlusion mesh.
 * The stock shader writes gl_FragDepth only, so colorWrite must stay off
 * or passthrough can pick up undefined/opaque color.
 */
export function hardenDepthOcclusionMesh(mesh: THREE.Mesh | null | undefined): boolean {
  if (!mesh) return false;
  const material = mesh.material;
  const materials = Array.isArray(material) ? material : [material];
  for (const entry of materials) {
    if (!entry) continue;
    entry.colorWrite = false;
    entry.depthWrite = true;
    entry.depthTest = true;
    entry.transparent = false;
    entry.needsUpdate = true;
  }
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.visible = true;
  mesh.userData.__sanctuaryDepthOccluder = true;
  return true;
}

/** Apply the in-session A/B preference without rebuilding the XR session. */
export function applyDepthOcclusionPreference(
  mesh: THREE.Mesh | null | undefined,
  enabled: boolean
): boolean {
  if (!mesh) return false;
  if (!enabled) {
    mesh.visible = false;
    mesh.userData.__sanctuaryDepthOccluder = true;
    return true;
  }
  return hardenDepthOcclusionMesh(mesh);
}

export function sessionHasDepthSensing(session: XRSession | null | undefined): boolean {
  const features = (session as XRSession & { enabledFeatures?: readonly string[] } | null)
    ?.enabledFeatures;
  if (!features) return false;
  return features.includes(XR_DEPTH_SENSING_FEATURE);
}
