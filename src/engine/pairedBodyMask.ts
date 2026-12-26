import * as THREE from 'three';
import { logDiagnostic } from './diagnostics';
import { markSubsystemInitialized } from './buildIdentity';
import { isVrmGarmentMaterialName } from './avatarMaterials';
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
  lastRefusal?: string;
};

const HAIR_OR_ACCESSORY =
  /hair|wig|bang|braid|plait|fringe|ponytail|ahoge|twin|hat|glass|earring|necklace|choker|bracelet|horn|tail|wing|ribbon/i;
const SHOE_LABEL = /shoe|boot|sneaker|heel|sandal|footwear|靴/i;
const FOOTWEAR_LABEL = /shoe|boot|sneaker|heel|sandal|footwear|sock|stocking|tights|靴/i;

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
  if (isHairOrAccessoryMesh(obj) && !FOOTWEAR_LABEL.test(materialLabel(obj))) return false;
  if (obj.userData.__sanctuaryClothingAttachment) return true;
  const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
  return materials.some((material) => isVrmGarmentMaterialName(material?.name));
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

type AlphaTest = (u: number, v: number) => boolean;

/**
 * Returns a test for "this texel is drawn", or null when the whole surface is drawn.
 * VRoid can keep covered skin in the mesh and hide it with texture alpha instead, and
 * garments use alpha for lace and openings, so geometry alone is not the visible shape.
 */
function buildVisibleTexelTest(mesh: THREE.Mesh): AlphaTest | null {
  const materials = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).filter(
    (material) => material && !(material as THREE.Material & { isOutline?: boolean }).isOutline
  );
  if (materials.length !== 1) return null;
  const material = materials[0] as THREE.MeshStandardMaterial;
  const map = material.map;
  if (!map || !mesh.geometry.getAttribute('uv')) return null;
  const cutoff = material.alphaTest > 0 ? material.alphaTest : material.transparent ? 0.05 : 0;
  if (cutoff <= 0) return null;
  const image = map.image as
    | { width?: number; height?: number; data?: ArrayLike<number> }
    | undefined;
  if (!image?.width || !image.height) return null;

  let width = image.width;
  let height = image.height;
  let pixels = image.data;
  if (!pixels) {
    if (typeof document === 'undefined') return null;
    try {
      const scale = Math.min(1, 512 / Math.max(width, height));
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(image as unknown as CanvasImageSource, 0, 0, width, height);
      pixels = ctx.getImageData(0, 0, width, height).data;
    } catch {
      return null;
    }
  }
  if (pixels.length < width * height * 4) return null;
  const texels = pixels;
  const threshold = (cutoff / Math.max(0.001, material.opacity)) * 255;
  const uv = new THREE.Vector2();
  map.updateMatrix();
  return (u, v) => {
    map.transformUv(uv.set(u, v));
    const x = Math.min(width - 1, Math.max(0, Math.floor(uv.x * width)));
    const y = Math.min(height - 1, Math.max(0, Math.floor(uv.y * height)));
    return texels[(y * width + x) * 4 + 3] >= threshold;
  };
}

/** True when none of the triangle is drawn. Sampled at its corners, edges and centre. */
function isTriangleInvisible(
  geometry: THREE.BufferGeometry,
  test: AlphaTest | null,
  a: number,
  b: number,
  c: number
): boolean {
  if (!test) return false;
  const uv = geometry.getAttribute('uv');
  if (!uv) return false;
  const au = uv.getX(a);
  const av = uv.getY(a);
  const bu = uv.getX(b);
  const bv = uv.getY(b);
  const cu = uv.getX(c);
  const cv = uv.getY(c);
  return !(
    test((au + bu + cu) / 3, (av + bv + cv) / 3) ||
    test(au, av) ||
    test(bu, bv) ||
    test(cu, cv) ||
    test((au + bu) / 2, (av + bv) / 2) ||
    test((bu + cu) / 2, (bv + cv) / 2) ||
    test((cu + au) / 2, (cv + av) / 2)
  );
}

/** One triangle as three points in the matching space, plus its position on the body. */
interface MatchTriangle {
  points: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  centre: THREE.Vector3;
  visible: boolean;
  uvs?: [THREE.Vector2, THREE.Vector2, THREE.Vector2];
}

/**
 * Find the counterpart of a triangle within a real tolerance. Rounding coordinates to a
 * grid key instead loses equal triangles whenever a coordinate lies near a rounding
 * boundary, and nine coordinates must all agree.
 */
function createTriangleMatcher(
  triangles: MatchTriangle[],
  tolerance: number,
  maxCentreDistance: number
): (triangle: Omit<MatchTriangle, 'visible'>) => MatchTriangle | null {
  const size = tolerance * 2;
  const cells = new Map<string, MatchTriangle[]>();
  const mean = (p: MatchTriangle['points'], out: THREE.Vector3) =>
    out.copy(p[0]).add(p[1]).add(p[2]).multiplyScalar(1 / 3);
  const m = new THREE.Vector3();
  for (const triangle of triangles) {
    mean(triangle.points, m);
    const key = `${Math.floor(m.x / size)},${Math.floor(m.y / size)},${Math.floor(m.z / size)}`;
    const cell = cells.get(key);
    if (cell) cell.push(triangle);
    else cells.set(key, [triangle]);
  }
  return (triangle) => {
    mean(triangle.points, m);
    const cx = Math.floor(m.x / size);
    const cy = Math.floor(m.y / size);
    const cz = Math.floor(m.z / size);
    let best: MatchTriangle | null = null;
    let bestError = Infinity;
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (let z = cz - 1; z <= cz + 1; z++) {
          for (const candidate of cells.get(`${x},${y},${z}`) ?? []) {
            if (candidate.centre.distanceTo(triangle.centre) > maxCentreDistance) continue;
            let error = 0;
            for (const point of triangle.points) {
              const nearest = Math.min(
                point.distanceTo(candidate.points[0]),
                point.distanceTo(candidate.points[1]),
                point.distanceTo(candidate.points[2])
              );
              error = nearest > tolerance ? Infinity : error + nearest;
            }
            if (error < bestError) {
              best = candidate;
              bestError = error;
            }
          }
        }
      }
    }
    return best;
  };
}

/** Tests whether a garment lies directly outside a point on the skin. */
function createCoverageTest(
  triangles: MatchTriangle[],
  texelTest: AlphaTest | null,
  size: number,
  innerSlack: number,
  reach: number
): (point: THREE.Vector3, normal: THREE.Vector3) => boolean {
  const cells = new Map<string, number[]>();
  const box = new THREE.Box3();
  triangles.forEach((triangle, id) => {
    if (!triangle.visible) return;
    box.setFromPoints(triangle.points);
    for (let x = Math.floor(box.min.x / size); x <= Math.floor(box.max.x / size); x++) {
      for (let y = Math.floor(box.min.y / size); y <= Math.floor(box.max.y / size); y++) {
        for (let z = Math.floor(box.min.z / size); z <= Math.floor(box.max.z / size); z++) {
          const key = `${x},${y},${z}`;
          const cell = cells.get(key);
          if (cell) cell.push(id);
          else cells.set(key, [id]);
        }
      }
    }
  });
  const ray = new THREE.Ray();
  const hit = new THREE.Vector3();
  const end = new THREE.Vector3();
  const hitUv = new THREE.Vector2();
  return (point, normal) => {
    // Start slightly inside so skin that pokes through the garment still counts as covered
    ray.origin.copy(point).addScaledVector(normal, -innerSlack);
    ray.direction.copy(normal);
    end.copy(point).addScaledVector(normal, reach);
    box.makeEmpty().expandByPoint(ray.origin).expandByPoint(end);
    for (let x = Math.floor(box.min.x / size); x <= Math.floor(box.max.x / size); x++) {
      for (let y = Math.floor(box.min.y / size); y <= Math.floor(box.max.y / size); y++) {
        for (let z = Math.floor(box.min.z / size); z <= Math.floor(box.max.z / size); z++) {
          for (const id of cells.get(`${x},${y},${z}`) ?? []) {
            const { points: [a, b, c], uvs } = triangles[id];
            if (
              ray.intersectTriangle(a, b, c, false, hit) &&
              hit.distanceTo(ray.origin) <= innerSlack + reach
            ) {
              // Skin behind a lace hole or opening is meant to be seen
              if (!texelTest || !uvs) return true;
              THREE.Triangle.getInterpolation(hit, a, b, c, uvs[0], uvs[1], uvs[2], hitUv);
              if (texelTest(hitUv.x, hitUv.y)) return true;
            }
          }
        }
      }
    }
    return false;
  };
}

/** Whether the neck or head bone has the largest influence on a vertex. */
function isNeckVertex(mesh: THREE.SkinnedMesh, vertex: number): boolean {
  const index = mesh.geometry.getAttribute('skinIndex');
  const weight = mesh.geometry.getAttribute('skinWeight');
  if (!index || !weight || !mesh.skeleton) return false;
  let best = 0;
  for (let k = 1; k < 4; k++) {
    if (weight.getComponent(vertex, k) > weight.getComponent(vertex, best)) best = k;
  }
  return /neck|head/i.test(mesh.skeleton.bones[index.getComponent(vertex, best)]?.name ?? '');
}

function triangleCount(geometry: THREE.BufferGeometry): number {
  const index = geometry.index;
  const position = geometry.getAttribute('position');
  const count = index?.count ?? position?.count ?? 0;
  return Math.floor(count / 3);
}

/**
 * Soft-body weights are baked onto the live geometry after the masks are built, so they can
 * exist only on a masked copy. Without this, the next garment toggle drops them, and WebGL
 * then feeds the shader its default attribute value, which displaces the whole skin.
 */
function keepAddedAttributes(body: THREE.SkinnedMesh, state: PairedBodyMaskState): void {
  const original = state.originalGeometry;
  const live = body.geometry;
  const vertexCount = original?.getAttribute('position')?.count;
  if (!live || live === original || !vertexCount) return;
  for (const [name, attribute] of Object.entries(live.attributes)) {
    if (!original.getAttribute(name) && attribute.count === vertexCount) {
      original.setAttribute(name, attribute);
    }
  }
}

/** Socks rebuilt from a painted skin texture: a garment that shoes must also be able to hide. */
function isPaintedSock(obj: THREE.Object3D): boolean {
  return Boolean(obj.userData.__sanctuaryPaintedSock);
}

function restorePairedBodyGeometry(body: THREE.SkinnedMesh): void {
  const state = body.userData.__sanctuaryPairedBodyMask as PairedBodyMaskState | undefined;
  if (!state) return;
  keepAddedAttributes(body, state);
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
    else if (isPairedClothingMesh(obj)) {
      garments.push(obj);
      if (isPaintedSock(obj)) bodies.push(obj);
    }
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
    // The user's toggle owns a sock's visibility
    if (isPaintedSock(body)) continue;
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
    keepAddedAttributes(body, state);

    const hiddenTriangles = new Set<number>();
    for (const garment of visibleGarments) {
      state.masksByGarment.get(garment)?.forEach((triangle) => hiddenTriangles.add(triangle));
    }

    state.lastRefusal = undefined;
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
    // Closed shoes may legitimately hide nearly all of a short sock
    if (maskDecision.refuse && !isPaintedSock(body)) {
      logDiagnostic('warning', 'model-fit', 'Paired body mask refused to destroy body geometry', {
        body: body.name,
        hiddenTriangles: hiddenTriangles.size,
        originalTriangles,
        reason: maskDecision.reason,
      });
      state.lastRefusal = String(maskDecision.reason);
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

    if (filteredIndices.length === 0 && isPaintedSock(body)) {
      // Fully hidden: keep one zero-area triangle so the geometry stays valid
      filteredIndices.push(getIndex(0), getIndex(0), getIndex(0));
      filteredGroups.push({ start: 0, count: 3, materialIndex: groups[0].materialIndex });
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
  const vertexCache = new Map<THREE.SkinnedMesh, Float32Array>();
  const getSkinnedWorldVertex = (
    mesh: THREE.SkinnedMesh,
    vertexIndex: number,
    target: THREE.Vector3
  ): THREE.Vector3 => {
    let cache = vertexCache.get(mesh);
    if (!cache) {
      cache = new Float32Array(mesh.geometry.getAttribute('position').count * 3).fill(NaN);
      vertexCache.set(mesh, cache);
    }
    const o = vertexIndex * 3;
    if (Number.isNaN(cache[o])) {
      mesh.getVertexPosition(vertexIndex, target).applyMatrix4(mesh.matrixWorld);
      root.worldToLocal(target).toArray(cache, o);
    }
    return target.fromArray(cache, o);
  };
  const texelTests = new Map<THREE.SkinnedMesh, AlphaTest | null>();
  for (const mesh of [...precutBodyMeshes, ...garmentMeshes]) {
    texelTests.set(mesh, buildVisibleTexelTest(mesh));
  }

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
      if (isTriangleInvisible(geometry, texelTests.get(mesh) ?? null, ia, ib, ic)) continue;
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

  const footwearMeshes = garmentMeshes.filter((garment) => FOOTWEAR_LABEL.test(materialLabel(garment)));

  const readTriangles = (mesh: THREE.SkinnedMesh, space: 'position' | 'uv'): MatchTriangle[] => {
    const geometry = mesh.geometry;
    const position = geometry.getAttribute('position');
    const uv = geometry.getAttribute('uv');
    if (!position || (space === 'uv' && !uv)) return [];
    const index = geometry.index;
    const count = index?.count ?? position.count;
    const test = texelTests.get(mesh) ?? null;
    const triangles: MatchTriangle[] = [];
    for (let i = 0; i + 2 < count; i += 3) {
      const ids = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k));
      const world = ids.map((id) => getSkinnedWorldVertex(mesh, id, new THREE.Vector3()));
      const points =
        space === 'position' ? world : ids.map((id) => new THREE.Vector3(uv.getX(id), uv.getY(id), 0));
      triangles.push({
        points: points as MatchTriangle['points'],
        centre: world[0].clone().add(world[1]).add(world[2]).multiplyScalar(1 / 3),
        visible: !isTriangleInvisible(geometry, test, ids[0], ids[1], ids[2]),
        uvs: test
          ? (ids.map((id) => new THREE.Vector2(uv.getX(id), uv.getY(id))) as MatchTriangle['uvs'])
          : undefined,
      });
    }
    return triangles;
  };

  // The creator-cut body shares its topology with the complete body: a triangle with a
  // visible counterpart is exposed skin, and one without was removed because clothing covers
  // it. Try the rest positions first, then the shared VRoid UV layout, which survives
  // differences in body shape or fit. Spatial proximity is only the last resort.
  type Correspondence = { matches: Map<THREE.SkinnedMesh, (MatchTriangle | null)[]>; count: number };
  const bodyTriangleTotal = bodyMeshes.reduce((sum, body) => sum + triangleCount(body.geometry), 0);
  const correspondenceAttempts: Record<string, number> = {};
  let precutTriangleCount = 0;
  let invisiblePrecutTriangleCount = 0;
  let correspondence: Correspondence | null = null;
  let correspondenceMethod = 'none';
  let correspondenceMatch: { space: 'position' | 'uv'; tolerance: number; reach: number } | null = null;
  for (const [method, space, tolerance, maxCentreDistance] of [
    ['position', 'position', 0.004 * maskScale, Infinity],
    ['uv', 'uv', 0.001, 0.12 * maskScale],
    ['position-loose', 'position', 0.01 * maskScale, Infinity],
  ] as const) {
    if (!precutBodyMeshes.length) break;
    const reference = precutBodyMeshes.flatMap((mesh) => readTriangles(mesh, space));
    if (!reference.length) continue;
    precutTriangleCount = reference.length;
    invisiblePrecutTriangleCount = reference.filter((triangle) => !triangle.visible).length;
    const match = createTriangleMatcher(reference, tolerance, maxCentreDistance);
    const attempt: Correspondence = { matches: new Map(), count: 0 };
    for (const body of bodyMeshes) {
      const found = readTriangles(body, space).map(match);
      attempt.matches.set(body, found);
      attempt.count += found.filter(Boolean).length;
    }
    correspondenceAttempts[method] = attempt.count;
    if (attempt.count >= 0.5 * Math.min(reference.length, bodyTriangleTotal)) {
      correspondence = attempt;
      correspondenceMethod = method;
      correspondenceMatch = { space, tolerance, reach: maxCentreDistance };
      break;
    }
  }

  logDiagnostic('info', 'model-fit', 'Paired VRoid mask surfaces sampled from refreshed skeleton poses', {
    bodyMeshes: bodyMeshes.map((mesh) => ({ name: mesh.name, vertices: mesh.geometry.getAttribute('position')?.count ?? 0 })),
    precutReferenceMeshes: precutBodyMeshes.map((mesh) => ({
      name: mesh.name,
      materials: (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((material) => material?.name ?? ''),
      vertices: mesh.geometry.getAttribute('position')?.count ?? 0,
    })),
    garments: garmentMeshes.map((mesh) => ({
      name: mesh.name,
      visible: isHierarchyVisible(mesh, root),
      materials: (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((material) => material?.name ?? ''),
      vertices: mesh.geometry.getAttribute('position')?.count ?? 0,
    })),
    referenceBucketCount: referenceBuckets.reduce((sum, buckets) => sum + buckets.size, 0),
    precutTriangleCount,
    invisiblePrecutTriangleCount,
    correspondenceMethod,
    correspondenceAttempts,
    garmentBucketCount: Array.from(garmentBuckets.values()).reduce((sum, buckets) => sum + buckets.size, 0),
    referenceDistanceMeters: referenceDistance,
    garmentAssignmentDistanceMeters: garmentDistance,
  });

  const readFace = (body: THREE.SkinnedMesh, ia: number, ib: number, ic: number): boolean => {
    getSkinnedWorldVertex(body, ia, tmpA);
    getSkinnedWorldVertex(body, ib, tmpB);
    getSkinnedWorldVertex(body, ic, tmpC);
    edgeA.subVectors(tmpB, tmpA);
    edgeB.subVectors(tmpC, tmpA);
    faceNormal.crossVectors(edgeA, edgeB).normalize();
    centroid.copy(tmpA).add(tmpB).add(tmpC).multiplyScalar(1 / 3);
    return faceNormal.lengthSq() >= 0.5;
  };
  const isExposedInReference = (body: THREE.SkinnedMesh, triangle: number): boolean => {
    if (correspondence) return Boolean(correspondence.matches.get(body)?.[triangle]?.visible);
    return referenceBuckets.some(
      (buckets) => nearestSurfaceDistance(centroid, faceNormal, buckets, referenceDistance, 'same') !== Infinity
    );
  };

  // An export that kept all of its skin says nothing about what the clothes cover
  let referenceRemovedCount = 0;
  if (referenceBuckets.length > 0) {
    for (const body of bodyMeshes) {
      const position = body.geometry.getAttribute('position');
      const index = body.geometry.index;
      const count = index?.count ?? position?.count ?? 0;
      for (let i = 0, triangle = 0; i + 2 < count; i += 3, triangle++) {
        const at = (k: number) => (index ? index.getX(i + k) : i + k);
        if (readFace(body, at(0), at(1), at(2)) && !isExposedInReference(body, triangle)) {
          referenceRemovedCount++;
        }
      }
    }
  }
  const referenceIsCut = referenceRemovedCount >= 0.01 * bodyTriangleTotal;
  // Exports often leave the feet in place because closed shoes hide them, so footwear is
  // always tested directly. Other garments are only tested when the reference is uncut.
  const coverageTests = new Map(
    (referenceBuckets.length === 0 ? [] : referenceIsCut ? footwearMeshes : garmentMeshes).map((garment) => [
      garment,
      createCoverageTest(
        readTriangles(garment, 'position'),
        texelTests.get(garment) ?? null,
        cellSize,
        0.006 * maskScale,
        0.03 * maskScale
      ),
    ])
  );
  // A painted sock lies exactly on the skin, so it replaces the skin triangles it was cut from
  const sockSkin = new Map<THREE.SkinnedMesh, (MatchTriangle | null)[]>();
  const paintedSock = garmentMeshes.find(isPaintedSock);
  if (paintedSock && correspondenceMatch) {
    const { space, tolerance, reach } = correspondenceMatch;
    const match = createTriangleMatcher(readTriangles(paintedSock, space), tolerance * 0.5, reach);
    for (const body of bodyMeshes) {
      if (body !== paintedSock) sockSkin.set(body, readTriangles(body, space).map(match));
    }
  }
  let coveredTriangleCount = 0;
  let unassignedTriangleCount = 0;
  let keptNeckTriangleCount = 0;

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
    const assignedTriangles: { centre: THREE.Vector3; garments: THREE.SkinnedMesh[] }[] = [];
    const unassignedTriangles: { centre: THREE.Vector3; triangle: number }[] = [];

    for (let i = 0, triangle = 0; i + 2 < count; i += 3, triangle++) {
      const ia = index ? index.getX(i) : i;
      const ib = index ? index.getX(i + 1) : i + 1;
      const ic = index ? index.getX(i + 2) : i + 2;
      if (!readFace(body, ia, ib, ic)) continue;

      if (referenceBuckets.length > 0) {
        if (paintedSock && sockSkin.get(body)?.[triangle]) {
          addTriangleToGarment(body, paintedSock, triangle);
          coveredTriangleCount++;
        }
        for (const [garment, isCovered] of coverageTests) {
          if (garment === body || (garment === paintedSock && sockSkin.has(body))) continue;
          if (
            isCovered(centroid, faceNormal) &&
            isCovered(tmpA, faceNormal) &&
            isCovered(tmpB, faceNormal) &&
            isCovered(tmpC, faceNormal)
          ) {
            addTriangleToGarment(body, garment, triangle);
            coveredTriangleCount++;
          }
        }
        if (!referenceIsCut || isExposedInReference(body, triangle)) continue;

        // Hide it for the garments that actually lie over it. Including every garment within
        // reach would leave a hole beside, say, a skirt after the top is switched off.
        const distances: [THREE.SkinnedMesh, number][] = [];
        for (const [garment, buckets] of garmentBuckets) {
          const distance = nearestSurfaceDistance(centroid, faceNormal, buckets, garmentDistance, 'either');
          if (distance !== Infinity) distances.push([garment, distance]);
        }
        const closest = Math.min(...distances.map(([, distance]) => distance));
        // The neck joins the head to the body. Hide it only under a garment that touches it.
        if (closest > referenceDistance && isNeckVertex(body, ia)) {
          keptNeckTriangleCount++;
          continue;
        }
        const covering = distances
          .filter(([, distance]) => distance <= closest + 0.02 * maskScale)
          .map(([garment]) => garment);

        if (covering.length === 0) {
          const preferShoes = centroid.y <= footCeiling && shoeMeshes.length > 0;
          const candidates = preferShoes ? shoeMeshes : garmentMeshes;
          let nearestDistance = fallbackAssignDistance;
          for (const garment of candidates) {
            const buckets = garmentBuckets.get(garment);
            if (!buckets) continue;
            const distance = nearestSurfaceDistance(centroid, faceNormal, buckets, fallbackAssignDistance, 'either');
            if (distance < nearestDistance) {
              covering[0] = garment;
              nearestDistance = distance;
            }
          }
        }
        if (covering.length > 0) {
          covering.forEach((garment) => addTriangleToGarment(body, garment, triangle));
          assignedTriangles.push({ centre: centroid.clone(), garments: covering });
        } else {
          unassignedTriangles.push({ centre: centroid.clone(), triangle });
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

    // Skin the creator removed under loose fabric can be far from any garment. It belongs to
    // whatever hides the nearest removed skin.
    for (const { centre, triangle } of unassignedTriangles) {
      let owner: THREE.SkinnedMesh[] | null = null;
      let ownerDistance = Infinity;
      if (correspondence) {
        for (const assigned of assignedTriangles) {
          const distance = assigned.centre.distanceToSquared(centre);
          if (distance < ownerDistance) {
            ownerDistance = distance;
            owner = assigned.garments;
          }
        }
      }
      if (owner) owner.forEach((garment) => addTriangleToGarment(body, garment, triangle));
      else unassignedTriangleCount++;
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
    visibleGarmentCount: garmentMeshes.filter((garment) => isHierarchyVisible(garment, root)).length,
    refusals: bodyMeshes.flatMap((body) => {
      const reason = (body.userData.__sanctuaryPairedBodyMask as PairedBodyMaskState).lastRefusal;
      return reason ? [{ body: body.name, reason }] : [];
    }),
    correspondenceMethod,
    matchedTriangleCount: correspondence?.count ?? 0,
    referenceIsCut,
    referenceRemovedCount,
    coveredTriangleCount,
    unassignedTriangleCount,
    keptNeckTriangleCount,
    perGarmentHiddenTriangleCounts: perGarment,
    originalTriangleCounts: bodyMeshes.map((body) => triangleCount((body.userData.__sanctuaryPairedBodyMask as PairedBodyMaskState).originalGeometry)),
    method: referenceBuckets.length > 0
      ? referenceIsCut
        ? 'authoritative-precut-body-difference+independent-garment-union'
        : 'uncut-reference-garment-coverage'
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