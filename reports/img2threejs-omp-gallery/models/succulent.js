export function createModel(T) {
  const root = new T.Group();
  root.name = 'Echeveria · three rosettes';
  const tau = Math.PI * 2;
  const step = tau / 8;
  let state = 1709;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const mesh = (geometry, material) => {
    const part = new T.Mesh(geometry, material);
    part.castShadow = part.receiveShadow = true;
    root.add(part);
    return part;
  };
  function geometry(positions, colors, indices) {
    const result = new T.BufferGeometry();
    result.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    if (colors) result.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    result.setIndex(indices);
    result.computeVertexNormals();
    return result;
  }
  function octagon(rings, tones) {
    const positions = [], colors = [], indices = [];
    const paint = new T.Color();
    for (let band = 0; band < rings.length - 1; band++) {
      const [r1, y1] = rings[band];
      const [r2, y2] = rings[band + 1];
      for (let panel = 0; panel < 8; panel++) {
        const a = (panel + 0.5) * step, b = a + step;
        const start = positions.length / 3;
        const tint = 0.96 + 0.045 * Math.sin(panel * 2.9) + 0.020 * Math.cos(panel * 0.8);
        paint.setHex(tones[band]).multiplyScalar(tint);
        positions.push(
          Math.sin(a) * r1, y1, Math.cos(a) * r1,
          Math.sin(b) * r1, y1, Math.cos(b) * r1,
          Math.sin(b) * r2, y2, Math.cos(b) * r2,
          Math.sin(a) * r2, y2, Math.cos(a) * r2,
        );
        for (let corner = 0; corner < 4; corner++) colors.push(paint.r, paint.g, paint.b);
        if (r1 > 0) indices.push(start, start + 1, start + 2);
        if (r2 > 0) indices.push(start, start + 2, start + 3);
      }
    }
    return geometry(positions, colors, indices);
  }
  const clay = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 });
  const vessel = mesh(octagon([
    [0, 0], [0.85, 0], [0.93, 0.041], [0.945, 0.101], [0.983, 0.121],
    [1.236, 1.046], [1.309, 1.083], [1.383, 1.126], [1.433, 1.302],
    [1.399, 1.354], [1.260, 1.354], [1.213, 1.302], [1.175, 1.053],
  ], [
    0x824536, 0xa85d47, 0xa9624c, 0xc2795b, 0xc67c5f, 0x9f5645,
    0xbd7558, 0xcb876a, 0xd99b7f, 0xde9d7e, 0xac654e, 0x93513f,
  ]), clay);
  vessel.name = 'Octagonal terracotta · beveled lip and foot';
  const soilHeight = 1.227;
  const soil = mesh(octagon([[1.212, 1.202], [1.191, soilHeight], [0, soilHeight]], [0x4a3b30, 0x493a2d]), clay);
  soil.name = 'Potting soil';

  const gritGeometry = new T.IcosahedronGeometry(1, 1);
  const gritPositions = gritGeometry.attributes.position;
  for (let i = 0; i < gritPositions.count; i++) {
    const x = gritPositions.getX(i), y = gritPositions.getY(i), z = gritPositions.getZ(i);
    const bump = 0.94 + 0.13 * Math.sin(5.3 * x + 2.7 * y) * Math.cos(4.8 * z - y);
    gritPositions.setXYZ(i, x * bump, y * bump, z * bump);
  }
  const grit = new T.InstancedMesh(gritGeometry, new T.MeshStandardMaterial({ roughness: 0.92, flatShading: true }), 190);
  grit.name = 'Stone top dressing and soil grains';
  grit.castShadow = grit.receiveShadow = true;
  root.add(grit);
  const dressing = [0xa39983, 0xc2ad92, 0x818877, 0x796a59, 0x9d7e61, 0xd1b9a0];
  const crumbs = [0x594539, 0x694f3c, 0x4b4034, 0x735843, 0x867159, 0x372e27];
  const stamp = new T.Object3D(), paint = new T.Color();
  for (let i = 0; i < grit.count; i++) {
    const visibleStone = i < 31;
    const angle = random() * tau;
    const boundary = 1.178 * Math.cos(step / 2) / Math.cos(angle - Math.round(angle / step) * step);
    const size = visibleStone ? 0.038 + 0.071 * random() : 0.012 + 0.027 * random();
    const radius = (boundary - size) * (visibleStone ? 0.60 + 0.4 * random() : Math.sqrt(random()));
    stamp.position.set(Math.sin(angle) * radius, soilHeight + size * 0.09, Math.cos(angle) * radius);
    stamp.rotation.set(0.5 * random(), random() * tau, 0.5 * random());
    stamp.scale.set(size * (0.67 + random() * 0.45), size * (0.35 + random() * 0.28), size * (0.56 + random() * 0.5));
    stamp.updateMatrix();
    grit.setMatrixAt(i, stamp.matrix);
    paint.setHex((visibleStone ? dressing : crumbs)[Math.floor(random() * dressing.length)]);
    grit.setColorAt(i, paint);
  }

  const foliar = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.66 });
  const stemMaterial = new T.MeshStandardMaterial({ color: 0x648773, roughness: 0.82 });
  const colorsOfLeaves = [
    [0x547d67, 0x8cad91, 0xd0d6b4],
    [0x4d7565, 0x7ca89b, 0xbcd5c6],
    [0x648870, 0xa3ba92, 0xd6d8ad],
  ].map(tints => tints.map(hex => new T.Color(hex)));
  const blush = new T.Color(0xb76e72);
  const color = new T.Color();
  function leaf(length, width, rise, tipLift, flesh, lean, palette, tipTint) {
    const positions = [], colors = [], indices = [];
    const longitudinal = 13, around = 12;
    const [base, surface, margin] = colorsOfLeaves[palette];
    function point(t, cross, top) {
      const envelope = Math.pow(Math.sin(Math.PI * t), 0.70) * (0.59 + 0.65 * t);
      positions.push(
        width * envelope * cross + lean * Math.sin(Math.PI * t) * t,
        rise * t + tipLift * t * t * t + envelope * flesh * (top * (top > 0 ? 0.81 : 1) + 0.79 * cross * cross),
        length * t * (0.94 + 0.06 * t),
      );
      color.copy(base).lerp(surface, Math.min(1, 0.15 + 1.15 * t));
      color.lerp(margin, (0.095 + 0.36 * Math.pow(Math.abs(cross), 3)) * Math.min(1, t * 1.8));
      color.lerp(blush, Math.min(1, t ** 13 * tipTint + t ** 5 * cross ** 6 * 0.12));
      color.multiplyScalar(top < 0 ? 1 + top * 0.15 : 1 + top * 0.055);
      colors.push(color.r, color.g, color.b);
    }
    point(0, 0, 0);
    for (let row = 1; row < longitudinal; row++) {
      for (let j = 0; j < around; j++) {
        const angle = j * tau / around;
        point(row / longitudinal, Math.cos(angle), Math.sin(angle));
      }
    }
    const tip = positions.length / 3;
    point(1, 0, 0);
    for (let j = 0; j < around; j++) {
      const next = (j + 1) % around;
      indices.push(0, 1 + next, 1 + j);
      for (let row = 0; row < longitudinal - 2; row++) {
        const a = 1 + row * around;
        indices.push(a + j, a + next, a + around + next, a + j, a + around + next, a + around + j);
      }
      const a = tip - around;
      indices.push(a + j, a + next, tip);
    }
    return geometry(positions, colors, indices);
  }
  function stem(x, y, z, size) {
    const h = y - soilHeight + 0.04;
    const stalk = mesh(new T.CylinderGeometry(0.115 * size, 0.080 * size, h, 9), stemMaterial);
    stalk.position.set(x, y - h / 2 - 0.01, z);
  }
  const rings = [
    // Count, length, half-width, initial rise, cupped tip lift, flesh, height offset.
    [10, 1.13, 0.337, 0.112, 0.234, 0.099, 0],
    [9, 0.872, 0.240, 0.234, 0.296, 0.095, 0.075],
    [7, 0.620, 0.165, 0.348, 0.294, 0.089, 0.122],
    [5, 0.350, 0.112, 0.458, 0.240, 0.073, 0.164],
    [3, 0.173, 0.079, 0.477, 0.123, 0.055, 0.192],
  ];
  function rosette(name, x, y, z, size, layers, rotation, tilt) {
    stem(x, y, z, size);
    const group = new T.Group();
    group.name = name;
    group.position.set(x, y, z);
    group.rotation.z = tilt;
    root.add(group);
    for (let ring = 0; ring < layers; ring++) {
      const [count, length, width, rise, lift, flesh, height] = rings[ring];
      for (let i = 0; i < count; i++) {
        const angle = rotation + (i + 0.47 * (ring % 2)) * tau / count + (random() - 0.5) * 0.108;
        const variation = 0.90 + random() * 0.19;
        const neighbor = size === 1 ? 1 - 0.17 * Math.max(0, Math.sin(angle)) : 1;
        const palette = (ring + i + (size < 1 ? 1 : 0)) % colorsOfLeaves.length;
        const shape = leaf(length * variation * neighbor, width * (0.9 + random() * 0.18), rise * variation,
          lift * (0.83 + random() * 0.31), flesh, (random() - 0.5) * length * 0.13, palette, 0.50 + 0.34 * random());
        const blade = new T.Mesh(shape, foliar);
        blade.castShadow = blade.receiveShadow = true;
        blade.scale.setScalar(size);
        const offset = (0.068 - ring * 0.011) * size;
        blade.position.set(Math.sin(angle) * offset, height * size, Math.cos(angle) * offset);
        blade.rotation.y = angle;
        group.add(blade);
      }
    }
  }
  rosette('Main rosette', -0.42, 1.775, -0.09, 1, 5, 0.16, 0.065);
  rosette('Rear offset', 0.65, 1.448, -0.46, 0.67, 4, 0.39, -0.14);
  rosette('Front offset', 0.63, 1.401, 0.625, 0.52, 4, 0.12, -0.12);

  return { root };
}
