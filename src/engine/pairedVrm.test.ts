import { strict as assert } from 'node:assert';

function describe(_name: string, run: () => void): void {
  run();
}

function it(name: string, run: () => void): void {
  run();
  console.log(`✓ ${name}`);
}

function expect(actual: unknown) {
  return {
    toBe(expected: unknown): void {
      assert.equal(actual, expected);
    },
    toBeLessThan(expected: number): void {
      assert.ok(typeof actual === 'number' && actual < expected, `Expected ${String(actual)} to be less than ${expected}`);
    },
  };
}
import * as THREE from 'three';
import { isPrecutSkinRenderer, isVrmGarmentMaterialName } from './avatarMaterials';
import { applyPairedBodyMaskForRoot, buildPairedBodyMasks } from './pairedBodyMask';

const SKIN = 'N00_000_00_Body_00_SKIN (Instance)';

/** Flat skinned grid in the XY plane, facing +Z. */
function grid(options: {
  name: string;
  material: string;
  z?: number;
  minY?: number;
  maxY?: number;
  offset?: number;
  keep?: (y: number) => boolean;
}): THREE.SkinnedMesh {
  const { name, material, z = 0, minY = 0, maxY = 1, offset = 0, keep = () => true } = options;
  const columns = 10;
  const rows = Math.round((maxY - minY) * 40);
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= columns; c++) {
      position.push(c * 0.025 + offset, minY + r * 0.025 + offset, z + offset);
      uv.push(c / columns, r / rows);
    }
  }
  for (let r = 0; r < rows; r++) {
    if (!keep(minY + (r + 0.5) * 0.025)) continue;
    for (let c = 0; c < columns; c++) {
      const a = r * (columns + 1) + c;
      const b = a + columns + 1;
      index.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const count = position.length / 3;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(count * 4).fill(0), 4));
  geometry.setAttribute(
    'skinWeight',
    new THREE.Float32BufferAttribute(Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)), 4)
  );
  geometry.setIndex(index);
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial({ name: material }));
  mesh.name = name;
  const bone = new THREE.Bone();
  mesh.add(bone);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([bone]));
  return mesh;
}

function pair(cut: (y: number) => boolean) {
  const root = new THREE.Group();
  const body = grid({ name: 'Body_(merged)', material: SKIN });
  // Half a millimetre of export noise used to defeat rounded position keys
  const reference = grid({ name: 'Body_(merged)', material: SKIN, offset: 0.0005, keep: cut });
  reference.userData.__sanctuaryPairedCutBody = true;
  const garment = (material: string, minY: number, maxY: number) => {
    const mesh = grid({ name: 'Body_(merged)_1', material, z: 0.012, minY, maxY });
    mesh.userData.__sanctuaryClothingAttachment = true;
    return mesh;
  };
  const dress = garment('N00_010_01_Onepiece_00_CLOTH (Instance)', 0.7, 0.8);
  const shoes = garment('N00_008_01_Shoes_01_CLOTH (Instance)', 0, 0.1);
  root.add(body, reference, dress, shoes);
  const drawn = (from: number, to: number) => {
    const { index } = body.geometry;
    const y = body.geometry.getAttribute('position');
    let count = 0;
    for (let i = 0; i < index!.count; i += 3) {
      const centre = (y.getY(index!.getX(i)) + y.getY(index!.getX(i + 1)) + y.getY(index!.getX(i + 2))) / 3;
      if (centre > from && centre < to) count++;
    }
    return count;
  };
  return { root, dress, shoes, reference, drawn, total: body.geometry.index!.count / 3 };
}

describe('paired VRM material classification', () => {
  it('recognises garments that share the VRoid body renderer name', () => {
    expect(isVrmGarmentMaterialName('N00_010_01_Onepiece_00_CLOTH (Instance)')).toBe(true);
    expect(isVrmGarmentMaterialName('N00_000_00_Socks_01 (Instance)')).toBe(true);
    expect(isVrmGarmentMaterialName(SKIN)).toBe(false);
  });

  it('does not mistake socks or hair for the skin cut-out', () => {
    expect(isPrecutSkinRenderer('Body_(merged)', [SKIN])).toBe(true);
    expect(isPrecutSkinRenderer('Body_(merged)_4', ['N00_000_00_Socks_01 (Instance)'])).toBe(false);
    expect(isPrecutSkinRenderer('Body_(merged)_3', ['N00_000_00_HairBack_00_HAIR'])).toBe(false);
  });
});

describe('paired body masks', () => {
  it('hides skin the creator removed, and feet left inside the shoes', () => {
    const { root, drawn, reference } = pair((y) => y < 0.7 || y > 0.8);
    buildPairedBodyMasks(root);
    expect(drawn(0.7, 0.8)).toBe(0);
    expect(drawn(0.005, 0.095)).toBeLessThan(10);
    expect(drawn(0.2, 0.6)).toBe(320);
    expect(reference.visible).toBe(false);
  });

  it('reverses each garment independently', () => {
    const { root, dress, shoes, drawn, total } = pair((y) => y < 0.7 || y > 0.8);
    buildPairedBodyMasks(root);
    dress.visible = false;
    applyPairedBodyMaskForRoot(root);
    expect(drawn(0.7, 0.8)).toBe(80);
    expect(drawn(0.005, 0.095)).toBeLessThan(10);
    shoes.visible = false;
    applyPairedBodyMaskForRoot(root);
    expect(drawn(-1, 2)).toBe(total);
  });

  it('uses garment coverage when the clothing export kept all of its skin', () => {
    const { root, drawn } = pair(() => true);
    buildPairedBodyMasks(root);
    expect(drawn(0.73, 0.77)).toBe(0);
    expect(drawn(0.2, 0.6)).toBe(320);
  });
});