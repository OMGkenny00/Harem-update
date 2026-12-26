import * as THREE from 'three';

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