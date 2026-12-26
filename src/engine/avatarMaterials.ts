import * as THREE from 'three';

const CLOTHING_OR_SHOE =
  /cloth|shoe|boot|sock|stocking|tops?|bottoms?|skirt|dress|outfit|wear|靴|服/i;
const SHEER_OR_CUTOUT = /lace|sheer|stocking|tights|veil|glass|lens/i;

function materialList(obj: THREE.Object3D): THREE.Material[] {
  const mesh = obj as THREE.Mesh;
  if (!mesh.material) return [];
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

function colorLuma(color?: THREE.Color | null): number {
  if (!color) return 1;
  return color.r + color.g + color.b;
}

/**
 * Keep clothing and shoe materials visible after paired VRM assembly.
 * Missing maps, leftover vertex colours, or crushed shade values can render
 * garments as black even when the source textures are valid.
 */
export function sanitizeAvatarMaterials(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh || obj instanceof THREE.SkinnedMesh)) return;
    const label = `${obj.name || ''} ${materialList(obj).map((material) => material.name || '').join(' ')}`;
    const isGarment = Boolean(obj.userData.__sanctuaryClothingAttachment) || CLOTHING_OR_SHOE.test(label);
    for (const material of materialList(obj)) {
      if (!material) continue;
      const std = material as THREE.MeshStandardMaterial & {
        isMToonMaterial?: boolean;
        shadeColorFactor?: THREE.Color;
        color?: THREE.Color;
        map?: THREE.Texture | null;
        vertexColors?: boolean;
      };

      if (std.vertexColors) std.vertexColors = false;

      if (std.map) {
        std.map.colorSpace = THREE.SRGBColorSpace;
        std.map.needsUpdate = true;
        if (colorLuma(std.color) < 0.2) std.color?.setRGB(1, 1, 1);
      }

      if (isGarment) {
        if (!SHEER_OR_CUTOUT.test(label)) {
          material.transparent = false;
          material.depthWrite = true;
          material.opacity = 1;
        }
        if (std.isMToonMaterial && std.shadeColorFactor && colorLuma(std.shadeColorFactor) < 0.12 && std.map) {
          std.shadeColorFactor.setRGB(0.45, 0.42, 0.42);
        }
        material.side = THREE.DoubleSide;
      }

      material.needsUpdate = true;
    }
  });
}
