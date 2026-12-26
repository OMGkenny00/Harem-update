import * as THREE from 'three';
import { logDiagnostic } from './diagnostics';
import { markSubsystemInitialized } from './buildIdentity';
import {
  geometryIndicesAreSane,
  logSanityRefusal,
  shouldRefuseBodyMask,
  skeletonBonesAreFinite,
} from './geometrySanity';

export type PairedBodyMaskState = {
  originalGeometry: THREE.BufferGeometry;
  originalIndexCount: number;
  masksByGarment: Map<THREE.Object3D, Set<number>>;
  maskedGeometry?: THREE.BufferGeometry;
  lastHiddenCount: number;
};

const HAIR_OR_ACCESSORY =
  /hair|wig|bang|braid|plait|fringe|ponytail|ahoge|twin|hat|glass|earring|necklace|choker|bracelet|horn|tail|wing|ribbon/i;
const SHOE_LABEL = /shoe|boot|sneaker|heel|sandal|footwear|靴/i;
const CLOTHING_MATERIAL =
  /(?:^|[_\s])CLOTH(?:[_\s)]|$)|(?:^|[_\s])(?:SOCKS?|STOCKINGS?|GLOVES?|MITTENS?|SHOES?|BOOTS?)(?:[_\s)]|$)/i;

function materialLabel(obj: THREE.Object3D): string {
  const mesh = obj as THREE.Mesh;
  const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
  return `${obj.name || ''} ${materials.map((material) => material?.name ?? '').join(' ')}`;
}

export function isHierarchyVisible(obj: THREE.Object3D, stopAt?: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    if (cur === stopAt) break;
    cur = cur.parent;
  }
  return true;
}

export function isHairOrAccessoryMesh(obj: THREE.Object3D): boolean {
  return HAIR_OR_ACCESSORY.test(materialLabel(obj));
}

export function isShoeGarment(obj: THREE.Object3D): boolean {
  return SHOE_LABEL.test(materialLabel(obj));
}

export function isPairedClothingMesh(obj: THREE.Object3D): obj is THREE.SkinnedMesh {
  if (!(obj instanceof THREE.SkinnedMesh)) return false;
  if (obj.userData.__sanctuaryPairedCutBody) return false;
  if (isHairOrAccessoryMesh(obj) && !SHOE_LABEL.test(materialLabel(obj))) return false;
  if (obj.userData.__sanctuaryClothingAttachment) return true;
  const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
  return materials.some((material) => CLOTHING_MATERIAL.test(material?.name ?? ''));
}

export function isCompleteBodyMesh(obj: THREE.Object3D): obj is THREE.SkinnedMesh {
  if (!(obj instanceof THREE.SkinnedMesh)) return false;
  if (obj.userData.__sanctuaryPairedCutBody) return false;
  if (isPairedClothingMesh(obj) || isHairOrAccessoryMesh(obj)) return false;
  const name = obj.name || '';
  if (/^Face_\(merged\)(?:_\d+)?$/i.test(name)) return false;
  if (/^Body_\(merged\)(?:_\d+)?$/i.test(name) || /^Body$/i.test(name)) return true;
  const materials = (Array.isArray(obj.material) ? obj.material : [obj.material])
    .map((material) => material?.name ?? '')
    .join(' ');
  return /SKIN/i.test(materials) && /body/i.test(`${name} ${materials}`) && !/face|hair|cloth/i.test(name);
}

function triangleCount(geometry: THREE.BufferGeometry): number {
  const index = geometry.index;
  const position = geometry.getAttribute('position');
  const count = index?.count ?? position?.count ?? 0;
  return Math.floor(count / 3);
}

function restorePairedBodyGeometry(body: THREE.SkinnedMesh): void {
  const state = body.userData.__sanctuaryPairedBodyMask as PairedBodyMaskState | undefined;
  if (!state) return;
  if (!state.originalGeometry?.getAttribute('position')) {
    logSanityRefusal('model-fit', 'Paired body mask restore refused because original geometry is missing', {
      body: body.name,
    });
    return;
  }
  if (body.geometry !== state.originalGeometry) body.geometry = state.originalGeometry;
  if (state.maskedGeometry) {
    state.maskedGeometry.dispose();
    state.maskedGeometry = undefined;
  }
  state.lastHiddenCount = 0;
}

function collectMaskMeshes(root: THREE.Group): {
  bodies: THREE.SkinnedMesh[];
  precutBodies: THREE.SkinnedMesh[];
  garments: THREE.SkinnedMesh[];
} {
  const bodies: THREE.SkinnedMesh[] = [];
  const precutBodies: THREE.SkinnedMesh[] = [];
  const garments: THREE.SkinnedMesh[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.SkinnedMesh)) return;
    if (obj.userData.__sanctuaryPairedCutBody) precutBodies.push(obj);
    else if (isPairedClothingMesh(obj)) garments.push(obj);
    else if (isCompleteBodyMesh(obj)) bodies.push(obj);
  });
  return { bodies, precutBodies, garments };
}

function refreshMaskSkeletons(meshes: THREE.SkinnedMesh[]): void {
  const seen = new Set<THREE.Skeleton>();
  for (const mesh of meshes) {
    mesh.updateMatrixWorld(true);
    if (mesh.skeleton && !seen.has(mesh.skeleton)) {
      if (!skeletonBonesAreFinite(mesh.skeleton)) {
        logSanityRefusal('model-fit', 'Skipped skeleton refresh because a bone matrix is non-finite', {
          mesh: mesh.name,
        });
        continue;
      }
      mesh.skeleton.update();
      seen.add(mesh.skeleton);
    }
  }
}

export function refreshAvatarSkeletons(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  const seen = new Set<THREE.Skeleton>();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.SkinnedMesh) || !obj.skeleton) return;
    if (seen.has(obj.skeleton)) return;
    if (!skeletonBonesAreFinite(obj.skeleton)) {
      logSanityRefusal('ragdoll', 'Skipped avatar skeleton refresh because a bone matrix is non-finite', {
        mesh: obj.name,
      });
      return;
    }
    obj.skeleton.update();
    seen.add(obj.skeleton);
  });
}

export function applyPairedBodyMaskForRoot(root: THREE.Group): void {
  root.updateMatrixWorld(true);
  const { bodies, precutBodies, garments } = collectMaskMeshes(root);

  for (const obj of [...bodies, ...precutBodies, ...garments]) {
    obj.userData.__sanctuaryPairedMaskRoot = root;
  }

  // The clothing export body is a cutout reference only. Never render it.
  for (const body of precutBodies) body.visible = false;
  for (const body of bodies) {
    if (body.userData.__sanctuaryOriginalPairedBodyVisible === undefined) {
      body.userData.__sanctuaryOriginalPairedBodyVisible = body.visible;
    }
    body.visible = Boolean(body.userData.__sanctuaryOriginalPairedBodyVisible);
  }

  const visibleGarments = garments.filter((garment) => isHierarchyVisible(garment, root));
  const visibleShoes = visibleGarments.some((garment) => isShoeGarment(garment));

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh || obj instanceof THREE.SkinnedMesh)) return;
    if (!/toe.?nail|toenail|nail.*toe|toe.*nail/i.test(materialLabel(obj))) return;
    if (obj.userData.__sanctuaryOriginalToeNailVisible === undefined) {
      obj.userData.__sanctuaryOriginalToeNailVisible = obj.visible;
    }
    obj.visible = Boolean(obj.userData.__sanctuaryOriginalToeNailVisible) && !visibleShoes;
  });

  for (const body of bodies) {
    const state = body.userData.__sanctuaryPairedBodyMask as PairedBodyMaskState | undefined;
    if (!state) continue;

    const hiddenTriangles = new Set<number>();
    for (const garment of visibleGarments) {
      state.masksByGarment.get(garment)?.forEach((triangle) => hiddenTriangles.add(triangle));
    }

    if (hiddenTriangles.size === 0) {
      restorePairedBodyGeometry(body);
      continue;
    }

    const geometry = state.originalGeometry;
    const sourceIndex = geometry.index;
    const position = geometry.getAttribute('position');
    if (!position) continue;
    if (!geometryIndicesAreSane(geometry)) {
      logSanityRefusal('model-fit', 'Paired body mask refused because original geometry indices are invalid', {
        body: body.name,
      });
      restorePairedBodyGeometry(body);
      continue;
    }
    const indexCount = sourceIndex?.count ?? position.count;
    const originalTriangles = Math.floor(indexCount / 3);
    const maskDecision = shouldRefuseBodyMask(hiddenTriangles.size, originalTriangles);
    if (maskDecision.refuse) {
      logDiagnostic('warning', 'model-fit', 'Paired body mask refused to destroy body geometry', {
        body: body.name,
        hiddenTriangles: hiddenTriangles.size,
        originalTriangles,
        reason: maskDecision.reason,
      });
      restorePairedBodyGeometry(body);
      continue;
    }

    const getIndex = (i: number) => (sourceIndex ? sourceIndex.getX(i) : i);
    const groups = geometry.groups.length
      ? geometry.groups.map((group) => ({
          start: group.start,
          count: group.count,
          materialIndex: group.materialIndex ?? 0,
        }))
      : [{ start: 0, count: indexCount, materialIndex: 0 }];
    const filteredIndices: number[] = [];
    const filteredGroups: Array<{ start: number; count: number; materialIndex: number }> = [];
    for (const group of groups) {
      const groupStart = filteredIndices.length;
      const end = Math.min(indexCount, group.start + group.count);
      for (let i = Math.max(0, group.start); i + 2 < end; i += 3) {
        const sourceTriangle = Math.floor(i / 3);
        if (hiddenTriangles.has(sourceTriangle)) continue;
        filteredIndices.push(getIndex(i), getIndex(i + 1), getIndex(i + 2));
      }
      if (filteredIndices.length > groupStart) {
        filteredGroups.push({
          start: groupStart,
          count: filteredIndices.length - groupStart,
          materialIndex: group.materialIndex,
        });
      }
    }

    if (filteredIndices.some((value) => value < 0 || value >= position.count)) {
      logSanityRefusal('model-fit', 'Paired body mask refused because a filtered index is out of range', {
        body: body.name,
        filteredIndexCount: filteredIndices.length,
        vertexCount: position.count,
      });
      restorePairedBodyGeometry(body);
      continue;
    }

    if (state.maskedGeometry) state.maskedGeometry.dispose();
    const masked = geometry.clone();
    masked.setIndex(new THREE.BufferAttribute(new Uint32Array(filteredIndices), 1));
    masked.clearGroups();
    filteredGroups.forEach((group) => masked.addGroup(group.start, group.count, group.materialIndex));
    masked.computeBoundingSphere();
    if (!geometryIndicesAreSane(masked)) {
      logSanityRefusal('model-fit', 'Paired body mask refused because the masked geometry failed a sanity check', {
        body: body.name,
      });
      masked.dispose();
      restorePairedBodyGeometry(body);
      continue;
    }
    body.geometry = masked;
    state.maskedGeometry = masked;
    state.lastHiddenCount = hiddenTriangles.size;
  }
}

export function buildPairedBodyMasks(root: THREE.Group): void {
  markSubsystemInitialized('paired-masks');
  root.updateMatrixWorld(true);
  const { bodies: bodyMeshes, precutBodies: precutBodyMeshes, garments: garmentMeshes } = collectMaskMeshes(root);
  if (!bodyMeshes.length || !garmentMeshes.length) return;

  const maskMeshes = [...bodyMeshes, ...precutBodyMeshes, ...garmentMeshes];
  refreshMaskSkeletons(maskMeshes);

  const maskScale = pairedMaskWorldScale(root);
  const cellSize = 0.025 * maskScale;
  const referenceDistance = 0.028 * maskScale;
  const garmentDistance = 0.09 * maskScale;
  const fallbackAssignDistance = 0.13 * maskScale;
  type SurfaceSample = { point: THREE.Vector3; normal: THREE.Vector3 };
  type SurfaceBuckets = Map<string, SurfaceSample[]>;
  const cellKey = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const cellOf = (p: THREE.Vector3) =>
    [Math.floor(p.x / cellSize), Math.floor(p.y / cellSize), Math.floor(p.z / cellSize)] as const;
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();
  const centroid = new THREE.Vector3();
  const faceNormal = new THREE.Vector3();
  const edgeA = new THREE.Vector3();
  const edgeB = new THREE.Vector3();
  const getSkinnedWorldVertex = (
    mesh: THREE.SkinnedMesh,
    vertexIndex: number,
    target: THREE.Vector3
  ): THREE.Vector3 => {
    mesh.getVertexPosition(vertexIndex, target).applyMatrix4(mesh.matrixWorld);
    return root.worldToLocal(target);
  };

  const buildSurfaceBuckets = (mesh: THREE.SkinnedMesh): SurfaceBuckets => {
    const buckets: SurfaceBuckets = new Map();
    const geometry = mesh.userData.__sanctuaryPairedCutBody
      ? mesh.geometry
      : ((mesh.userData.__sanctuaryPairedBodyMask as PairedBodyMaskState | undefined)?.originalGeometry ?? mesh.geometry);
    const position = geometry.getAttribute('position');
    if (!position) return buckets;
    const index = geometry.index;
    const count = index?.count ?? position.count;
    const addSample = (point: THREE.Vector3, normal: THREE.Vector3) => {
      const [x, y, z] = cellOf(point);
      const key = cellKey(x, y, z);
      const bucket = buckets.get(key);
      const sample = { point: point.clone(), normal: normal.clone() };
      if (bucket) bucket.push(sample);
      else buckets.set(key, [sample]);
    };
    for (let i = 0; i + 2 < count; i += 3) {
      const ia = index ? index.getX(i) : i;
      const ib = index ? index.getX(i + 1) : i + 1;
      const ic = index ? index.getX(i + 2) : i + 2;
      getSkinnedWorldVertex(mesh, ia, tmpA);
      getSkinnedWorldVertex(mesh, ib, tmpB);
      getSkinnedWorldVertex(mesh, ic, tmpC);
      edgeA.subVectors(tmpB, tmpA);
      edgeB.subVectors(tmpC, tmpA);
      faceNormal.crossVectors(edgeA, edgeB).normalize();
      if (faceNormal.lengthSq() < 0.5) continue;
      centroid.copy(tmpA).add(tmpB).add(tmpC).multiplyScalar(1 / 3);
      addSample(tmpA, faceNormal);
      addSample(tmpB, faceNormal);
      addSample(tmpC, faceNormal);
      addSample(centroid, faceNormal);
      addSample(tmpA.clone().add(tmpB).multiplyScalar(0.5), faceNormal);
      addSample(tmpB.clone().add(tmpC).multiplyScalar(0.5), faceNormal);
      addSample(tmpC.clone().add(tmpA).multiplyScalar(0.5), faceNormal);
    }
    return buckets;
  };

  const nearestSurfaceDistance = (
    point: THREE.Vector3,
    normal: THREE.Vector3,
    buckets: SurfaceBuckets,
    maxDistance: number,
    normalMode: 'same' | 'either'
  ): number => {
    const [cx, cy, cz] = cellOf(point);
    const reach = Math.ceil(maxDistance / cellSize);
    let best = Infinity;
    for (let dx = -reach; dx <= reach; dx++) {
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dz = -reach; dz <= reach; dz++) {
          const samples = buckets.get(cellKey(cx + dx, cy + dy, cz + dz));
          if (!samples) continue;
          for (const sample of samples) {
            const distance = point.distanceTo(sample.point);
            if (distance > maxDistance || distance >= best) continue;
            const dot = normal.dot(sample.normal);
            if (normalMode === 'same' ? dot < 0.35 : Math.abs(dot) < 0.2) continue;
            best = distance;
          }
        }
      }
    }
    return best;
  };

  const addTriangleToGarment = (
    body: THREE.SkinnedMesh,
    garment: THREE.SkinnedMesh,
    triangle: number
  ) => {
    const state = body.userData.__sanctuaryPairedBodyMask as PairedBodyMaskState;
    let mask = state.masksByGarment.get(garment);
    if (!mask) {
      mask = new Set<number>();
      state.masksByGarment.set(garment, mask);
    }
    mask.add(triangle);
  };

  for (const body of bodyMeshes) {
    const existing = body.userData.__sanctuaryPairedBodyMask as PairedBodyMaskState | undefined;
    if (existing) restorePairedBodyGeometry(body);
    const originalGeometry = existing?.originalGeometry ?? body.geometry.clone();
    if (body.geometry !== originalGeometry && !existing) {
      // Keep the live mesh on a stable original copy so later toggles never
      // sample or filter an already-masked index buffer.
    }
    body.geometry = originalGeometry;
    body.userData.__sanctuaryPairedBodyMask = {
      originalGeometry,
      originalIndexCount: originalGeometry.index?.count ?? originalGeometry.getAttribute('position')?.count ?? 0,
      masksByGarment: new Map<THREE.Object3D, Set<number>>(),
      lastHiddenCount: 0,
    } satisfies PairedBodyMaskState;
    body.userData.__sanctuaryPairedMaskRoot = root;
  }

  refreshMaskSkeletons(bodyMeshes);

  const referenceBuckets: SurfaceBuckets[] = precutBodyMeshes.map(buildSurfaceBuckets).filter((buckets) => buckets.size > 0);
  const garmentBuckets = new Map<THREE.SkinnedMesh, SurfaceBuckets>(
    garmentMeshes.map((garment) => [garment, buildSurfaceBuckets(garment)])
  );
  const shoeMeshes = garmentMeshes.filter((garment) => isShoeGarment(garment));

  // VRoid's paired exports commonly preserve the complete body's vertex
  // positions and triangle topology in the creator-cut reference. Use that
  // correspondence first: a triangle present in the pre-cut body is exposed
  // skin and must never be hidden by a garment. Spatial matching remains only
  // a fallback for exports whose topology differs.
  const trianglePositionKey = (mesh: THREE.SkinnedMesh, a: number, b: number, c: number): string => {
    const points = [getSkinnedWorldVertex(mesh, a, new THREE.Vector3()),
      getSkinnedWorldVertex(mesh, b, new THREE.Vector3()),
      getSkinnedWorldVertex(mesh, c, new THREE.Vector3())];
    const quant = Math.max(250, Math.round(1000 / maskScale));
    const keys = points.map((point) =>
      `${Math.round(point.x * quant)},${Math.round(point.y * quant)},${Math.round(point.z * quant)}`
    ).sort();
    return keys.join('|');
  };
  const precutTriangleKeys = new Set<string>();
  let precutTriangleCount = 0;
  for (const reference of precutBodyMeshes) {
    const geometry = reference.geometry;
    const position = geometry.getAttribute('position');
    if (!position) continue;
    const index = geometry.index;
    const count = index?.count ?? position.count;
    for (let i = 0; i + 2 < count; i += 3) {
      const a = index ? index.getX(i) : i;
      const b = index ? index.getX(i + 1) : i + 1;
      const c = index ? index.getX(i + 2) : i + 2;
      precutTriangleKeys.add(trianglePositionKey(reference, a, b, c));
      precutTriangleCount++;
    }
  }
  let exactPrecutTriangleMatches = 0;

  logDiagnostic('info', 'model-fit', 'Paired VRoid mask surfaces sampled from refreshed skeleton poses', {
    bodyMeshes: bodyMeshes.map((mesh) => ({ name: mesh.name, vertices: mesh.geometry.getAttribute('position')?.count ?? 0 })),
    precutReferenceMeshes: precutBodyMeshes.map((mesh) => ({ name: mesh.name, vertices: mesh.geometry.getAttribute('position')?.count ?? 0 })),
    garments: garmentMeshes.map((mesh) => ({
      name: mesh.name,
      materials: (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((material) => material?.name ?? ''),
      vertices: mesh.geometry.getAttribute('position')?.count ?? 0,
    })),
    referenceBucketCount: referenceBuckets.reduce((sum, buckets) => sum + buckets.size, 0),
    precutTriangleCount,
    exactPrecutTriangleMatches,
    garmentBucketCount: Array.from(garmentBuckets.values()).reduce((sum, buckets) => sum + buckets.size, 0),
    referenceDistanceMeters: referenceDistance,
    garmentAssignmentDistanceMeters: garmentDistance,
  });

  for (const body of bodyMeshes) {
    const state = body.userData.__sanctuaryPairedBodyMask as PairedBodyMaskState;
    const geometry = state.originalGeometry;
    const position = geometry.getAttribute('position');
    if (!position) continue;
    const index = geometry.index;
    const count = index?.count ?? position.count;
    const bodyBox = new THREE.Box3();
    for (let v = 0; v < position.count; v++) {
      getSkinnedWorldVertex(body, v, tmpA);
      bodyBox.expandByPoint(tmpA);
    }
    const bodyHeight = Math.max(0.2, bodyBox.max.y - bodyBox.min.y);
    const footCeiling = bodyBox.min.y + bodyHeight * 0.14;

    for (let i = 0, triangle = 0; i + 2 < count; i += 3, triangle++) {
      const ia = index ? index.getX(i) : i;
      const ib = index ? index.getX(i + 1) : i + 1;
      const ic = index ? index.getX(i + 2) : i + 2;
      getSkinnedWorldVertex(body, ia, tmpA);
      getSkinnedWorldVertex(body, ib, tmpB);
      getSkinnedWorldVertex(body, ic, tmpC);
      edgeA.subVectors(tmpB, tmpA);
      edgeB.subVectors(tmpC, tmpA);
      faceNormal.crossVectors(edgeA, edgeB).normalize();
      if (faceNormal.lengthSq() < 0.5) continue;
      centroid.copy(tmpA).add(tmpB).add(tmpC).multiplyScalar(1 / 3);

      if (referenceBuckets.length > 0) {
        if (precutTriangleKeys.has(trianglePositionKey(body, ia, ib, ic))) {
          exactPrecutTriangleMatches++;
          continue;
        }
        const existsInPrecut = referenceBuckets.some(
          (buckets) => nearestSurfaceDistance(centroid, faceNormal, buckets, referenceDistance, 'same') !== Infinity
        );
        if (existsInPrecut) continue;

        let assigned = false;
        for (const [garment, buckets] of garmentBuckets) {
          const distance = nearestSurfaceDistance(centroid, faceNormal, buckets, garmentDistance, 'either');
          if (distance === Infinity) continue;
          addTriangleToGarment(body, garment, triangle);
          assigned = true;
        }

        if (!assigned) {
          const preferShoes = centroid.y <= footCeiling && shoeMeshes.length > 0;
          const candidates = preferShoes ? shoeMeshes : garmentMeshes;
          let nearest: THREE.SkinnedMesh | null = null;
          let nearestDistance = fallbackAssignDistance;
          for (const garment of candidates) {
            const buckets = garmentBuckets.get(garment);
            if (!buckets) continue;
            const distance = nearestSurfaceDistance(centroid, faceNormal, buckets, fallbackAssignDistance, 'either');
            if (distance < nearestDistance) {
              nearest = garment;
              nearestDistance = distance;
            }
          }
          if (nearest) addTriangleToGarment(body, nearest, triangle);
        }
        continue;
      }

      garmentBuckets.forEach((buckets, garment) => {
        if (
          nearestSurfaceDistance(tmpA, faceNormal, buckets, referenceDistance, 'either') !== Infinity &&
          nearestSurfaceDistance(tmpB, faceNormal, buckets, referenceDistance, 'either') !== Infinity &&
          nearestSurfaceDistance(tmpC, faceNormal, buckets, referenceDistance, 'either') !== Infinity
        ) {
          addTriangleToGarment(body, garment, triangle);
        }
      });
    }
  }

  applyPairedBodyMaskForRoot(root);
  const perGarment: Record<string, number> = {};
  let totalHidden = 0;
  bodyMeshes.forEach((body) => {
    const state = body.userData.__sanctuaryPairedBodyMask as PairedBodyMaskState;
    state.masksByGarment.forEach((mask, garment) => {
      const garmentMesh = garment as THREE.SkinnedMesh;
      const label = `${garmentMesh.name}:${(Array.isArray(garmentMesh.material) ? garmentMesh.material : [garmentMesh.material]).map((m) => m?.name ?? '').join(',')}`;
      perGarment[label] = (perGarment[label] ?? 0) + mask.size;
    });
    totalHidden += state.lastHiddenCount;
  });
  logDiagnostic('info', 'model-fit', 'Reversible paired VRoid body masks prepared', {
    bodyMeshCount: bodyMeshes.length,
    precutReferenceMeshCount: precutBodyMeshes.length,
    garmentMeshCount: garmentMeshes.length,
    hiddenBodyTriangleCount: totalHidden,
    perGarmentHiddenTriangleCounts: perGarment,
    originalTriangleCounts: bodyMeshes.map((body) => triangleCount((body.userData.__sanctuaryPairedBodyMask as PairedBodyMaskState).originalGeometry)),
    method: referenceBuckets.length > 0
      ? 'authoritative-precut-body-difference+independent-garment-union'
      : 'garment-surface-coverage-fallback',
  });
}

function maskRootOwnsMesh(root: THREE.Object3D, mesh: THREE.Object3D): boolean {
  let current: THREE.Object3D | null = mesh;
  while (current) {
    if (current === root) return true;
    current = current.parent;
  }
  return false;
}

export function refreshPairedBodyMaskFromMeshes(meshesById: Map<string, THREE.Object3D[]>): void {
  const objects = new Set<THREE.Object3D>();
  meshesById.forEach((items) => items.forEach((item) => objects.add(item)));
  const roots = new Set<THREE.Group>();
  for (const obj of objects) {
    const root = obj.userData.__sanctuaryPairedMaskRoot as THREE.Group | undefined;
    if (root && maskRootOwnsMesh(root, obj)) roots.add(root);
  }
  roots.forEach((root) => applyPairedBodyMaskForRoot(root));
}

export function pairedMaskWorldScale(root: THREE.Object3D): number {
  const scale = new THREE.Vector3();
  root.getWorldScale(scale);
  return Math.max(0.05, (Math.abs(scale.x) + Math.abs(scale.y) + Math.abs(scale.z)) / 3);
}
