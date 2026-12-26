import * as THREE from 'three';
import { logDiagnostic } from './diagnostics';

const CLOTHING_OR_SHOE =
  /cloth|shoe|boot|sock|stocking|gloves?|mittens?|tops?|bottoms?|skirt|dress|outfit|wear|靴|服/i;

const VRM_GARMENT_MATERIAL =
  /(?:^|[_\s.])(?:CLOTH|SOCKS?|STOCKINGS?|TIGHTS|LEGWEAR|GLOVES?|MITTENS?|SHOES?|BOOTS?)(?:[_\s.)]|$)/i;

/**
 * Whether a VRM material belongs to a garment. VRoid puts skin, clothes, socks and
 * shoes on renderers that are all named "Body_(merged)_N", so only the material name
 * can tell them apart. This is the single definition used by import, masks and toggles.
 */
export function isVrmGarmentMaterialName(name: string | undefined): boolean {
  return VRM_GARMENT_MATERIAL.test(name ?? '');
}

/**
 * Whether the renderer is the skin cut-out from a paired clothing export. A canonical
 * body name alone is not proof: hair and socks can use the same renderer name.
 */
export function isPrecutSkinRenderer(meshName: string, materialNames: string[]): boolean {
  if (!/body/i.test(meshName)) return false;
  if (materialNames.some(isVrmGarmentMaterialName)) return false;
  if (materialNames.some((name) => /SKIN/i.test(name))) return true;
  return (
    /^Body_\(merged\)(?:_\d+)?$/i.test(meshName) &&
    !materialNames.some((name) => /HAIR|FACE|EYE/i.test(name))
  );
}

function materialList(obj: THREE.Object3D): THREE.Material[] {
  const mesh = obj as THREE.Mesh;
  if (!mesh.material) return [];
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

/**
 * Apply only safe base-colour texture corrections to paired avatar garments.
 * Preserve the source material's alpha mode, opacity, side and colour tint:
 * those settings carry intentional cutout, sheer and layered-clothing data.
 */
export function sanitizeAvatarMaterials(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh || obj instanceof THREE.SkinnedMesh)) return;
    const materials = materialList(obj);
    const label = `${obj.name || ''} ${materials.map((material) => material.name || '').join(' ')}`;
    const isGarment = Boolean(obj.userData.__sanctuaryClothingAttachment) || CLOTHING_OR_SHOE.test(label);
    for (const material of materials) {
      if (!material) continue;
      const std = material as THREE.MeshStandardMaterial & {
        vertexColors?: boolean;
        map?: THREE.Texture | null;
      };

      let changed = false;
      // A material requesting vertex colours without a geometry colour
      // attribute can shade the entire garment incorrectly (often black).
      // Keep authored vertex colours whenever the geometry actually has them.
      if (isGarment && std.vertexColors && !obj.geometry.getAttribute('color')) {
        std.vertexColors = false;
        changed = true;
      }

      // THREE treats base-colour maps as sRGB. Correcting this is safe and
      // does not alter alpha, normal, mask or other data maps.
      if (std.map && std.map.colorSpace !== THREE.SRGBColorSpace) {
        std.map.colorSpace = THREE.SRGBColorSpace;
        std.map.needsUpdate = true;
      }
      if (changed) material.needsUpdate = true;
    }
  });
}

type Pixels = { data: ArrayLike<number>; width: number; height: number };

const pixelCache = new WeakMap<object, Pixels | null>();

/** Texture pixels at up to 512 px. Unsmoothed, so hard alpha edges stay hard. */
function readTexturePixels(texture: THREE.Texture | null | undefined): Pixels | null {
  const image = texture?.image as
    | { width?: number; height?: number; data?: ArrayLike<number> }
    | undefined;
  if (!image?.width || !image.height) return null;
  const cached = pixelCache.get(image);
  if (cached !== undefined) return cached;
  let result: Pixels | null = null;
  if (image.data) {
    if (image.data.length >= image.width * image.height * 4) {
      result = { data: image.data, width: image.width, height: image.height };
    }
  } else if (typeof document !== 'undefined') {
    try {
      const scale = Math.min(1, 512 / Math.max(image.width, image.height));
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(image as unknown as CanvasImageSource, 0, 0, width, height);
        result = { data: ctx.getImageData(0, 0, width, height).data, width, height };
      }
    } catch {
      result = null;
    }
  }
  pixelCache.set(image, result);
  return result;
}

const sampleUv = new THREE.Vector2();

/** Offset of the texel under a UV coordinate, following the texture's own transform and wrap. */
function texelOffset(texture: THREE.Texture, pixels: Pixels, u: number, v: number): number {
  texture.transformUv(sampleUv.set(u, v));
  const x = Math.min(pixels.width - 1, Math.max(0, Math.floor(sampleUv.x * pixels.width)));
  const y = Math.min(pixels.height - 1, Math.max(0, Math.floor(sampleUv.y * pixels.height)));
  return (y * pixels.width + x) * 4;
}

/** Visit evenly spread points of one triangle in UV space; larger triangles get more points. */
function sampleTriangleUvs(
  uv: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  ids: [number, number, number],
  pixels: Pixels,
  visit: (u: number, v: number, weight: number) => void
): void {
  const [a, b, c] = ids;
  const au = uv.getX(a);
  const av = uv.getY(a);
  const bu = uv.getX(b) - au;
  const bv = uv.getY(b) - av;
  const cu = uv.getX(c) - au;
  const cv = uv.getY(c) - av;
  const texels = Math.abs(bu * cv - bv * cu) * 0.5 * pixels.width * pixels.height;
  const count = Math.min(256, Math.max(3, Math.ceil(texels / 8)));
  for (let k = 0; k < count; k++) {
    let s = (0.5 + k * 0.7548776662) % 1;
    let t = (0.5 + k * 0.5698402910) % 1;
    if (s + t > 1) {
      s = 1 - s;
      t = 1 - t;
    }
    visit(au + bu * s + cu * t, av + bv * s + cv * t, texels / count);
  }
}

type AlphaUse = { clear: number; partial: number };

/** Shares of the drawn surface whose texture is fully clear, and neither clear nor solid. */
function measureAlphaUse(
  geometry: THREE.BufferGeometry,
  texture: THREE.Texture,
  start: number,
  end: number
): AlphaUse | null {
  const uv = geometry.getAttribute('uv');
  const pixels = readTexturePixels(texture);
  if (!uv || !pixels) return null;
  if (texture.matrixAutoUpdate) texture.updateMatrix();
  const index = geometry.index;
  let total = 0;
  let clear = 0;
  let partial = 0;
  for (let i = start; i + 2 < end; i += 3) {
    const ids = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k)) as [number, number, number];
    sampleTriangleUvs(uv, ids, pixels, (u, v, weight) => {
      const alpha = pixels.data[texelOffset(texture, pixels, u, v) + 3];
      total += weight;
      if (alpha < 26) clear += weight;
      else if (alpha < 230) partial += weight;
    });
  }
  return total > 0 ? { clear: clear / total, partial: partial / total } : null;
}

type MToonAlphaMaterial = THREE.Material & {
  isMToonMaterial?: boolean;
  map?: THREE.Texture | null;
  alphaMode?: string;
  alphaCutoff?: number;
};

/**
 * Give garments the same correction as the MToon eyelashes, where their texture calls for it:
 * alpha is on/off (lace, hems, openings) but the material blends it, which stops the garment
 * writing depth, or ignores it, which draws the cut-away parts as solid patches.
 * An authored cutoff, a sheer fabric and a fully solid garment are all left as imported.
 */
export function applyGarmentAlphaCutouts(root: THREE.Object3D): void {
  const report: Record<string, unknown>[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj.userData.__sanctuaryPairedCutBody) return;
    const materials = materialList(obj) as MToonAlphaMaterial[];
    const isAttachment = Boolean(obj.userData.__sanctuaryClothingAttachment);
    const geometry = obj.geometry as THREE.BufferGeometry;
    const drawn = geometry.index?.count ?? geometry.getAttribute('position')?.count ?? 0;
    const measured = new Map<string, AlphaUse | null>();
    materials.forEach((material, slot) => {
      if (!material?.isMToonMaterial || !material.map) return;
      if (!isAttachment && !isVrmGarmentMaterialName(material.name)) return;
      const authored = {
        transparent: material.transparent,
        alphaTest: material.alphaTest,
        opacity: material.opacity,
      };
      const group = Array.isArray(obj.material)
        ? geometry.groups.find((entry) => entry.materialIndex === slot)
        : undefined;
      if (Array.isArray(obj.material) && !group) return;
      const start = group?.start ?? 0;
      const end = Math.min(drawn, start + (group?.count ?? drawn));
      const key = `${material.map.uuid}:${start}:${end}`;
      if (!measured.has(key)) measured.set(key, measureAlphaUse(geometry, material.map, start, end));
      const use = measured.get(key);

      let decision: string;
      if (material.alphaTest > 0) decision = 'authored cutout kept';
      else if (!use) decision = 'texture not readable, unchanged';
      else if (material.opacity < 0.99 || use.partial > 0.2) decision = 'sheer or blended, unchanged';
      else if (!material.transparent && use.clear < 0.002) decision = 'solid, unchanged';
      else if (!material.transparent && use.clear > 0.6) {
        decision = 'opaque with unused alpha, unchanged';
      } else {
        decision = 'cutout applied';
        material.alphaTest = 0.5;
        material.transparent = false;
        material.depthWrite = true;
        if ('alphaMode' in material) material.alphaMode = 'MASK';
        if ('alphaCutoff' in material) material.alphaCutoff = 0.5;
        material.needsUpdate = true;
      }
      report.push({
        mesh: obj.name,
        material: material.name,
        slot,
        authored,
        clearShare: use ? Number(use.clear.toFixed(4)) : null,
        partialShare: use ? Number(use.partial.toFixed(4)) : null,
        decision,
      });
    });
  });
  if (report.length > 0) {
    logDiagnostic('info', 'model-fit', 'Garment texture alpha decisions', { materials: report });
  }
}

const LEG_BONE = /(?:upper|lower)_?leg|thigh|knee|calf|shin|foot|toe/i;
const SOCK_MATERIAL = /sock|stocking|tights|legwear|kneehigh|ソックス|靴下|タイツ|ニーソ/i;

function dominantBoneName(mesh: THREE.SkinnedMesh, vertex: number): string {
  const index = mesh.geometry.getAttribute('skinIndex');
  const weight = mesh.geometry.getAttribute('skinWeight');
  if (!index || !weight || !mesh.skeleton) return '';
  let best = 0;
  for (let k = 1; k < 4; k++) {
    if (weight.getComponent(vertex, k) > weight.getComponent(vertex, best)) best = k;
  }
  return mesh.skeleton.bones[index.getComponent(vertex, best)]?.name ?? '';
}

export type ClothingRendererEntry = {
  mesh: THREE.Object3D;
  name: string;
  materials: string[];
  textures: string[];
  triangles: number;
  mainBones: string[];
};

/** List every renderer in a clothing file with what identifies it. Read-only. */
export function describeClothingRenderers(root: THREE.Object3D): ClothingRendererEntry[] {
  const entries: ClothingRendererEntry[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const materials = materialList(obj) as (THREE.Material & { map?: THREE.Texture | null })[];
    const geometry = obj.geometry as THREE.BufferGeometry;
    const index = geometry.index;
    const count = index?.count ?? geometry.getAttribute('position')?.count ?? 0;
    const bones = new Map<string, number>();
    if (obj instanceof THREE.SkinnedMesh) {
      const step = Math.max(1, Math.floor(count / 600));
      for (let i = 0; i < count; i += step) {
        const bone = dominantBoneName(obj, index ? index.getX(i) : i);
        if (bone) bones.set(bone, (bones.get(bone) ?? 0) + 1);
      }
    }
    entries.push({
      mesh: obj,
      name: obj.name,
      materials: materials.map((material) => material?.name ?? ''),
      textures: materials.map((material) => {
        const image = material?.map?.image as { width?: number; height?: number } | undefined;
        return material?.map ? `${material.map.name || '(unnamed)'} ${image?.width ?? 0}x${image?.height ?? 0}` : 'none';
      }),
      triangles: Math.floor(count / 3),
      mainBones: [...bones.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([bone]) => bone),
    });
  });
  return entries;
}

export type SockResolution = {
  source: 'renderer' | 'painted-on-skin' | 'none-found' | 'undetermined';
  evidence: Record<string, unknown>;
};

/**
 * Find where a paired clothing export keeps its socks.
 *
 * They are either a renderer with its own material, or painted into the clothing file's skin
 * texture. The second kind disappears in a paired import, because the clothing file's skin is
 * only a masking reference and the body file's bare skin is drawn. It is proven by comparing
 * both skin textures at the same UVs, with the skin outside the legs as the baseline. The
 * painted leg triangles then become their own garment, on the clothing file's own geometry,
 * weights and texture, so they deform, toggle and mask like any other.
 */
export function resolvePairedSocks(
  clothingMeshes: THREE.SkinnedMesh[],
  bodyMeshes: THREE.SkinnedMesh[]
): SockResolution {
  const separate = clothingMeshes.filter((mesh) =>
    materialList(mesh).some((material) => SOCK_MATERIAL.test(material.name || ''))
  );
  if (separate.length > 0) {
    return {
      source: 'renderer',
      evidence: { renderers: separate.map((mesh) => `${mesh.name}: ${materialList(mesh)[0].name}`) },
    };
  }

  const isSkin = (material: THREE.Material) =>
    /SKIN/i.test(material.name || '') && !/face/i.test(material.name || '');
  const skinMap = (mesh: THREE.SkinnedMesh | undefined) =>
    (mesh
      ? (materialList(mesh).find(isSkin) as (THREE.Material & { map?: THREE.Texture | null }) | undefined)
      : undefined)?.map ?? null;
  const cut = clothingMeshes.find((mesh) => mesh.userData.__sanctuaryPairedCutBody && skinMap(mesh));
  const cutMap = skinMap(cut);
  const bodyMap = skinMap(bodyMeshes.find((mesh) => skinMap(mesh)));
  const cutPixels = readTexturePixels(cutMap);
  const bodyPixels = readTexturePixels(bodyMap);
  const uv = cut?.geometry.getAttribute('uv');
  if (!cut || !cutMap || !bodyMap || !cutPixels || !bodyPixels || !uv) {
    return { source: 'undetermined', evidence: { reason: 'No readable skin texture pair to compare' } };
  }
  cutMap.updateMatrix();
  bodyMap.updateMatrix();

  const geometry = cut.geometry;
  const index = geometry.index;
  const drawn = index?.count ?? geometry.getAttribute('position').count;
  const first = geometry.groups[0]?.start ?? 0;
  const end = Math.min(drawn, first + (geometry.groups[0]?.count ?? drawn));
  type LegTriangle = { ids: [number, number, number]; samples: number[][] };
  const legs: LegTriangle[] = [];
  const baseline: number[][] = [];
  for (let i = first; i + 2 < end; i += 3) {
    const ids = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k)) as [number, number, number];
    const samples: number[][] = [];
    sampleTriangleUvs(uv, ids, cutPixels, (u, v) => {
      if (samples.length >= 16) return;
      const a = texelOffset(cutMap, cutPixels, u, v);
      const b = texelOffset(bodyMap, bodyPixels, u, v);
      if (cutPixels.data[a + 3] < 128 || bodyPixels.data[b + 3] < 128) return;
      samples.push([0, 1, 2].map((k) => cutPixels.data[a + k] - bodyPixels.data[b + k]));
    });
    if (samples.length === 0) continue;
    if (LEG_BONE.test(dominantBoneName(cut, ids[0]))) legs.push({ ids, samples });
    else baseline.push(samples[0]);
  }
  if (legs.length < 40 || baseline.length < 40) {
    return {
      source: 'undetermined',
      evidence: { reason: 'Too little skin to compare', legTriangles: legs.length, otherTriangles: baseline.length },
    };
  }
  // A different skin tone between the files is not a sock, so subtract the usual difference
  const tone = [0, 1, 2].map((k) => {
    const values = baseline.map((sample) => sample[k]).sort((a, b) => a - b);
    return values[values.length >> 1];
  });
  const differs = (sample: number[]) =>
    Math.hypot(sample[0] - tone[0], sample[1] - tone[1], sample[2] - tone[2]) > 45;
  const otherShare = baseline.filter(differs).length / baseline.length;
  const painted = legs.filter(({ samples }) => samples.filter(differs).length >= samples.length * 0.25);
  const legShare = painted.length / legs.length;
  const evidence = {
    skinMaterial: materialList(cut).find(isSkin)?.name ?? '',
    legTriangles: legs.length,
    legShareUnlikeBareSkin: Number(legShare.toFixed(3)),
    otherShareUnlikeBareSkin: Number(otherShare.toFixed(3)),
  };
  if (otherShare > 0.35) {
    return { source: 'undetermined', evidence: { ...evidence, reason: 'The two skin textures differ everywhere' } };
  }
  if (legShare < 0.12) return { source: 'none-found', evidence };

  const sockGeometry = geometry.clone();
  const triangles = painted.flatMap(({ ids }) => ids);
  const slots = Array.isArray(cut.material) ? cut.material.length : 1;
  sockGeometry.clearGroups();
  sockGeometry.setIndex(triangles);
  // Surface and outline draw the same triangles
  if (Array.isArray(cut.material)) {
    for (let slot = 0; slot < slots; slot++) sockGeometry.addGroup(0, triangles.length, slot);
  }
  const sockMaterials = materialList(cut).map((material) => {
    const copy = material.clone();
    copy.name = 'Socks_01_CLOTH';
    return copy;
  });
  const sock = new THREE.SkinnedMesh(
    sockGeometry,
    Array.isArray(cut.material) ? sockMaterials : sockMaterials[0]
  );
  sock.name = 'Socks_(painted)';
  sock.frustumCulled = cut.frustumCulled;
  sock.castShadow = cut.castShadow;
  sock.receiveShadow = cut.receiveShadow;
  sock.layers.mask = cut.layers.mask;
  sock.position.copy(cut.position);
  sock.quaternion.copy(cut.quaternion);
  sock.scale.copy(cut.scale);
  sock.userData = {
    __mergeSourceIdx: cut.userData.__mergeSourceIdx,
    __mergeSourceName: cut.userData.__mergeSourceName,
    __sanctuaryClothingAttachment: true,
    __sanctuaryPaintedSock: true,
  };
  cut.parent?.add(sock);
  sock.bindMode = cut.bindMode;
  sock.bind(cut.skeleton, cut.bindMatrix);
  sock.updateMatrixWorld(true);
  return { source: 'painted-on-skin', evidence: { ...evidence, sockTriangles: painted.length } };
}