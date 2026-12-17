export const FBX_TRUNCATED_SKINNING_WARNING =
  'THREE.FBXLoader: Vertex has more than 4 skinning weights assigned to vertex. Deleting additional weights.';

export interface FbxLoaderWarningCapture<T> {
  value: T;
  truncatedInfluenceGeometryCount: number;
}

/**
 * FBXLoader emits its >4-influence warning once per geometry parse, not once
 * per vertex. Capture that specific warning while preserving normal console
 * output so import diagnostics can report how many geometries were affected.
 *
 * FBXLoader.parse() is synchronous, so the temporary console wrapper is
 * restored before control returns to the event loop.
 */
export function captureFbxLoaderWarnings<T>(parse: () => T): FbxLoaderWarningCapture<T> {
  const originalWarn = console.warn;
  let truncatedInfluenceGeometryCount = 0;

  console.warn = (...args: unknown[]) => {
    if (args[0] === FBX_TRUNCATED_SKINNING_WARNING) {
      truncatedInfluenceGeometryCount++;
    }
    originalWarn.apply(console, args);
  };

  try {
    return {
      value: parse(),
      truncatedInfluenceGeometryCount,
    };
  } finally {
    console.warn = originalWarn;
  }
}
