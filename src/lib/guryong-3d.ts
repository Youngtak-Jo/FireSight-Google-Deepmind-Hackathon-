/**
 * 데모 4 구룡마을 3D — 판잣집 밀집 마을 (시연용 단순화)
 * 북쪽: 양재대로와 건너편 아파트 단지 / 남쪽: 구룡산 / 마을: 떡솜·비닐 지붕 단층 판잣집
 * 좌표계: x = 동(+)/서(-), z = 남(+)/북(-), y = 위(+), 단위 m
 */
import * as THREE from 'three';
import type { SceneSpec } from './incident-engine';

export function isGuryongScene(spec: SceneSpec): boolean {
  return spec.envelopeId.includes('guryong');
}

const mat = (color: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0.02, ...extra });

function tree(x: number, z: number, s = 1): THREE.Group {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18 * s, 0.25 * s, 1.6 * s, 6), mat(0x6b4f2a));
  trunk.position.y = 0.8 * s;
  const crown = new THREE.Mesh(new THREE.ConeGeometry(1.4 * s, 3.2 * s, 7), mat(0x2f6b3a));
  crown.position.y = 3 * s;
  g.add(trunk, crown);
  g.position.set(x, 0, z);
  return g;
}

/** 주변: 흙바닥 마을, 북쪽 양재대로·아파트, 남쪽 구룡산 숲 */
export function createGuryongEnvironment(spec: SceneSpec): THREE.Group {
  const g = new THREE.Group();
  g.name = 'guryong_environment';
  const bW = spec.dimensions.width || 54;
  const bD = spec.dimensions.depth || 36;

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), mat(0x8a7f6c));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.03;
  ground.receiveShadow = true;
  g.add(ground);

  // 마을 안 골목 바닥 (시멘트)
  const lane = mat(0xa8a29e);
  const mainLane = new THREE.Mesh(new THREE.PlaneGeometry(bW + 8, 3), lane);
  mainLane.rotation.x = -Math.PI / 2;
  mainLane.position.set(0, -0.01, 0);
  g.add(mainLane);

  // 북쪽 양재대로 (편도 4차로 가정) + 진입로
  const roadZ = -bD / 2 - 14;
  const road = new THREE.Mesh(new THREE.PlaneGeometry(200, 18), mat(0x2a2d34));
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0, roadZ);
  g.add(road);
  const paint = new THREE.MeshBasicMaterial({ color: 0xf5f5f4 });
  for (let x = -96; x < 96; x += 8) {
    for (const dz of [-4.5, 4.5]) {
      const d = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 0.18), paint);
      d.rotation.x = -Math.PI / 2;
      d.position.set(x, 0.01, roadZ + dz);
      g.add(d);
    }
  }
  const center = new THREE.Mesh(new THREE.PlaneGeometry(200, 0.3), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
  center.rotation.x = -Math.PI / 2;
  center.position.set(0, 0.012, roadZ);
  g.add(center);
  const access = new THREE.Mesh(new THREE.PlaneGeometry(6, 14), mat(0x3f3f46));
  access.rotation.x = -Math.PI / 2;
  access.position.set(5.5, 0.005, -bD / 2 - 3.5);
  g.add(access);

  // 양재대로 건너편 아파트 단지 (개포동)
  const apt = mat(0xd6d3d1);
  const aptWin = mat(0x94a3b8);
  for (let i = 0; i < 6; i++) {
    const h = 22 + (i % 3) * 6;
    const b = new THREE.Mesh(new THREE.BoxGeometry(14, h, 9), apt);
    b.position.set(-70 + i * 28, h / 2, roadZ - 26);
    b.castShadow = true;
    g.add(b);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(14.05, h * 0.9, 0.1), aptWin);
    stripe.position.set(-70 + i * 28, h / 2, roadZ - 21.45);
    g.add(stripe);
  }

  // 남쪽 구룡산 (완만한 언덕 + 숲)
  const hillMat = mat(0x3f6b3b);
  for (let i = 0; i < 5; i++) {
    const hill = new THREE.Mesh(new THREE.SphereGeometry(30 + (i % 2) * 10, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), hillMat);
    hill.scale.set(1.3, 0.55, 0.8);
    hill.position.set(-80 + i * 40, -1, bD / 2 + 38);
    g.add(hill);
  }
  for (let i = 0; i < 40; i++) {
    const x = -bW / 2 - 10 + ((i * 37) % (bW + 30));
    const z = bD / 2 + 5 + ((i * 13) % 18);
    g.add(tree(x, z, 0.8 + ((i * 7) % 5) / 10));
  }
  // 마을 둘레 나무 몇 그루
  for (const [x, z] of [
    [-bW / 2 - 4, -8],
    [-bW / 2 - 5, 9],
    [bW / 2 + 4, -10],
    [bW / 2 + 5, 12],
  ]) g.add(tree(x, z, 0.9));

  g.add(createGuryongHouses(spec));
  return g;
}

/** 판잣집: 낮은 벽(비닐·합판) + 떡솜·천막 지붕. 불난 집은 그을린 색, 지붕 일부 내려앉음 */
export function createGuryongHouses(spec: SceneSpec): THREE.Group {
  const g = new THREE.Group();
  g.name = 'guryong_houses';
  const floor = spec.floors[0];
  if (!floor) return g;
  const burning = new Set(spec.fireZones.filter((z) => z.hasFlames && z.roomId).map((z) => z.roomId!));
  const smoky = new Set(spec.fireZones.filter((z) => !z.hasFlames && z.roomId).map((z) => z.roomId!));
  const wallColors = [0x9ca3af, 0x7c8ea3, 0xb7a58a, 0x8b9a8b, 0xa3a3a3];
  const roofColors = [0x4b6a8a, 0x6b7280, 0x857560, 0x3f5f7f, 0x5b5b5b];
  floor.rooms.forEach((r, i) => {
    if (r.type === 'corridor') return;
    const w = r.bounds.width - 0.4;
    const d = r.bounds.depth - 0.4;
    const isFire = burning.has(r.id);
    const h = r.type === 'mechanical' ? 2.6 : 2.2;
    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      mat(isFire ? 0x3f3a36 : wallColors[i % wallColors.length], { transparent: true, opacity: isFire ? 0.55 : 0.9 })
    );
    wall.position.set(r.bounds.x, h / 2, r.bounds.z);
    wall.castShadow = true;
    wall.receiveShadow = true;
    wall.name = `house_${r.id}`;
    g.add(wall);
    // 지붕 (경사 + 떡솜 덮개). 불난 집은 지붕이 반쯤 내려앉음
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.6, 0.25, d + 0.6),
      mat(isFire ? 0x1f1b18 : smoky.has(r.id) ? 0x52525b : roofColors[i % roofColors.length], { transparent: isFire, opacity: isFire ? 0.6 : 1 })
    );
    roof.position.set(r.bounds.x, h + 0.15, r.bounds.z);
    roof.rotation.x = isFire ? 0.18 : 0.06;
    if (isFire) roof.position.y -= 0.6;
    g.add(roof);
    // 지붕 위 떡솜 더미·폐타이어 (판자촌 특징)
    if (!isFire && i % 2 === 0) {
      const pad = new THREE.Mesh(new THREE.BoxGeometry(w * 0.5, 0.3, d * 0.4), mat(0xd6cfc2));
      pad.position.set(r.bounds.x - w * 0.15, h + 0.42, r.bounds.z + d * 0.1);
      g.add(pad);
    }
    // LPG통 (집 앞)
    if (r.type !== 'mechanical') {
      const can = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.9, 10), mat(0xc2410c, { metalness: 0.4, roughness: 0.5 }));
      const front = r.bounds.z < 0 ? r.bounds.z + d / 2 + 0.3 : r.bounds.z - d / 2 - 0.3;
      can.position.set(r.bounds.x + w / 2 - 0.5, 0.45, front);
      g.add(can);
    }
  });
  return g;
}
