export function createModel(T) {
  const root = new T.Group();
  root.name = 'Coral lighthouse on basalt';
  const v = (x, y, z) => new T.Vector3(x, y, z);
  const up = v(0, 1, 0);
  const radial = (a, r, y) => v(Math.sin(a) * r, y, Math.cos(a) * r);
  const style = (color, roughness, metalness = 0) => new T.MeshStandardMaterial({ color, roughness, metalness });
  const basalt = new T.MeshStandardMaterial({ roughness: .93, vertexColors: true });
  const masonry = style(0xa19c8a, .88);
  const coping = style(0xc5bca8, .84);
  const ivory = style(0xefe2c7, .81);
  const ivoryJoint = style(0xbcb4a3, .87);
  const coral = style(0xd9725c, .76);
  const coralJoint = style(0xc16251, .83);
  const teal = style(0x3e6b6e, .48, .37);
  const darkTeal = style(0x294d52, .54, .37);
  const copperTeal = style(0x739c91, .53, .44);
  const glazing = new T.MeshStandardMaterial({ color: 0x76b6b4, transparent: true, opacity: .32, depthWrite: false, roughness: .24, metalness: .12 });
  const window = style(0x365a60, .32, .24);
  const wood = style(0x45686a, .67);
  const woodLight = style(0x527b78, .64);
  const brass = style(0xc49767, .40, .63);
  const lens = new T.MeshStandardMaterial({ color: 0xffcc83, emissive: 0xffa04d, emissiveIntensity: .69, roughness: .25, metalness: .05 });
  const lensRib = new T.MeshStandardMaterial({ color: 0xffe0a2, emissive: 0xffbc6d, emissiveIntensity: .29, roughness: .27 });

  function mesh(parent, geometry, material, casts = true) {
    const m = new T.Mesh(geometry, material);
    m.castShadow = casts;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  function cylinder(parent, from, to, r0, r1, material, segments = 12) {
    const axis = to.clone().sub(from);
    const m = mesh(parent, new T.CylinderGeometry(r1, r0, axis.length(), segments), material);
    m.position.copy(from).lerp(to, .5);
    m.quaternion.setFromUnitVectors(up, axis.normalize());
    return m;
  }
  function disc(parent, r0, r1, y0, y1, material, segments = 48) {
    return cylinder(parent, v(0, y0, 0), v(0, y1, 0), r0, r1, material, segments);
  }
  function box(parent, w, h, d, x, y, z, material) {
    const m = mesh(parent, new T.BoxGeometry(w, h, d), material);
    m.position.set(x, y, z);
    return m;
  }
  function rail(radius, y, thickness, material) {
    const m = mesh(root, new T.TorusGeometry(radius, thickness, 6, 64), material);
    m.rotateX(Math.PI / 2);
    m.position.y = y;
  }

  // Fractured basalt: shared ridge rings, with darker, recessed layer boundaries.
  const outline = [1.12, .95, 1.07, .91, 1.09, .96, 1.05, .95, 1.10, .93, 1.11, 1.03, .92, 1.13, .98];
  const strata = [
    [0, .918, 0x293741], [.088, 1, 0x3d4a55], [.113, 1.017, 0x53616a], [.135, .974, 0x313e47],
    [.225, .985, 0x485761], [.246, .978, 0x67757a], [.274, .890, 0x374650], [.363, .906, 0x54626a],
    [.402, .871, 0x717d80], [.427, .799, 0x414f57], [.524, .798, 0x59696d], [.568, .755, 0x78827f]
  ];
  function rock(x, z, width, height, depth, yaw) {
    const count = outline.length;
    const rings = strata.map(([level, size], j) => outline.map((irregularity, i) => {
      const a = i * Math.PI * 2 / count + .07 * Math.sin(i * 5) + yaw;
      const r = size * irregularity * (1 + .025 * Math.sin(i * 2 + j * 1.2));
      const y = j === 0 ? 0 : level + .029 * Math.sin(i * 2.1 + yaw) + .014 * Math.sin(i * 3 + j * .7);
      return v(x + Math.cos(a) * r * width - level * .10, y * height, z + Math.sin(a) * r * depth + level * .043);
    }));
    const points = [], colors = [];
    function face(a, b, c, color, variation) {
      points.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      const r = color.r * variation, g = color.g * variation, bTone = color.b * variation;
      colors.push(r, g, bTone, r, g, bTone, r, g, bTone);
    }
    const bottom = v(x, 0, z);
    const top = v(x, .563 * height, z);
    const baseColor = new T.Color(strata[0][2]);
    const topColor = new T.Color(strata[strata.length - 1][2]);
    const upper = rings[rings.length - 1];
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count;
      face(bottom, rings[0][i], rings[0][next], baseColor, .88);
      face(top, upper[next], upper[i], topColor, .94 + .13 * Math.sin(i * 2.71));
    }
    for (let j = 0; j < strata.length - 1; j++) {
      const color = new T.Color(strata[j][2]);
      for (let i = 0; i < count; i++) {
        const next = (i + 1) % count;
        const variance = .89 + .19 * (.5 + .5 * Math.sin(i * 5.17 + j * .71 + yaw));
        const a = rings[j][i], b = rings[j + 1][i], c = rings[j][next], d = rings[j + 1][next];
        face(a, b, c, color, variance);
        face(c, b, d, color, variance + .03 * Math.cos(i * 3 + j));
      }
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(points, 3));
    geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    mesh(root, geometry, basalt);
  }
  rock(-.03, -.035, 1.12, 1, .89, .11);
  rock(.78, .19, .43, .51, .43, .48);
  rock(-.76, .19, .44, .64, .42, .80);
  rock(.29, -.57, .49, .53, .45, .29);

  disc(root, .580, .568, .516, .594, masonry);
  disc(root, .570, .537, .594, .623, coping);
  const bandHeights = [.619, .775, 1.126, 1.682, 2.105, 2.568];
  const radiusAt = y => .512 - (y - bandHeights[0]) * .075;
  for (let i = 1; i < bandHeights.length; i++) {
    const lower = bandHeights[i - 1], upper = bandHeights[i];
    disc(root, radiusAt(lower), radiusAt(upper), lower, upper, i % 2 === 0 ? coral : ivory);
  }
  for (const [y, material] of [[.705, ivoryJoint], [.936, coralJoint], [1.290, ivoryJoint], [1.489, ivoryJoint], [1.883, coralJoint], [2.269, ivoryJoint], [2.412, ivoryJoint]]) {
    disc(root, radiusAt(y) + .0018, radiusAt(y + .005) + .0018, y, y + .005, material);
  }
  disc(root, .378, .386, 2.526, 2.574, coping);
  disc(root, .389, .423, 2.574, 2.619, ivory);

  function doorframe(yaw, y) {
    const part = new T.Group();
    part.position.copy(radial(yaw, radiusAt(y) - .033, y));
    part.rotation.y = yaw;
    root.add(part);
    return part;
  }
  function arch(parent, width, height, bottom, z, depth, material) {
    const r = width / 2, straight = bottom + height - r;
    const shape = new T.Shape();
    shape.moveTo(-r, bottom);
    shape.lineTo(r, bottom);
    shape.lineTo(r, straight);
    shape.absarc(0, straight, r, 0, Math.PI, false);
    shape.closePath();
    const m = mesh(parent, new T.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 9 }), material);
    m.position.z = z;
  }
  const door = doorframe(.24, .677);
  arch(door, .274, .434, 0, -.021, .066, coping);
  arch(door, .218, .396, 0, .044, .009, darkTeal);
  arch(door, .201, .385, .005, .053, .009, wood);
  for (const x of [-.061, -.022, .018, .059]) {
    box(door, .005, .282 + (.06 - Math.abs(x)) * .92, .002, x, .151 + (.06 - Math.abs(x)) * .46, .063, darkTeal);
  }
  box(door, .187, .029, .007, 0, .12, .064, woodLight);
  box(door, .038, .073, .009, .067, .196, .065, darkTeal);
  const knob = mesh(door, new T.SphereGeometry(.014, 12, 8), brass);
  knob.position.set(.069, .2, .079);
  box(door, .294, .038, .119, 0, -.013, .048, masonry);
  box(door, .337, .042, .172, 0, -.053, .076, coping);
  box(door, .378, .038, .224, 0, -.093, .102, masonry);

  for (const [yaw, y] of [[.28, 1.729], [-1.91, 1.318], [2.71, 2.178]]) {
    const opening = doorframe(yaw, y);
    arch(opening, .140, .231, 0, .005, .044, coping);
    arch(opening, .102, .194, .014, .048, .011, window);
    box(opening, .010, .170, .008, 0, .107, .059, darkTeal);
    box(opening, .105, .008, .008, 0, .103, .059, darkTeal);
    box(opening, .162, .024, .056, 0, .005, .044, ivoryJoint);
  }

  const gallery = .618;
  disc(root, .428, .588, 2.610, 2.663, darkTeal);
  disc(root, .605, .628, 2.656, 2.691, teal);
  disc(root, .628, .628, 2.690, 2.710, copperTeal);
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5;
    cylinder(root, radial(a, .367, 2.487), radial(a, .560, 2.655), .023, .023, teal);
  }
  for (let i = 0; i < 14; i++) {
    const a = i * Math.PI / 7;
    cylinder(root, radial(a, gallery, 2.703), radial(a, gallery, 2.929), .012, .011, copperTeal, 8);
  }
  rail(gallery, 2.815, .007, copperTeal);
  rail(gallery, 2.927, .015, copperTeal);

  const octagon = 8;
  const cabin = .355;
  disc(root, .360, .367, 2.710, 2.749, darkTeal, octagon);
  disc(root, .365, .352, 2.749, 2.781, teal, octagon);
  disc(root, .355, .370, 3.147, 3.179, teal, octagon);
  for (let i = 0; i < octagon; i++) {
    const a = i * Math.PI / 4;
    const b = a + Math.PI / 4;
    cylinder(root, radial(a, cabin, 2.773), radial(a, cabin, 3.160), .017, .015, darkTeal);
    cylinder(root, radial(a, cabin, 2.838), radial(b, cabin, 2.838), .009, .009, teal, 8);
    const width = 2 * cabin * Math.sin(Math.PI / 8);
    const pane = mesh(root, new T.PlaneGeometry(width, .376), glazing, false);
    pane.position.copy(radial((a + b) / 2, cabin * Math.cos(Math.PI / 8), 2.962));
    pane.rotation.y = (a + b) / 2;
  }

  // An enclosed Fresnel drum supplies the motion, without a projected beam.
  disc(root, .157, .145, 2.753, 2.782, brass, 28);
  disc(root, .106, .102, 2.782, 2.852, darkTeal, 24);
  const beacon = new T.Group();
  beacon.position.y = 2.959;
  root.add(beacon);
  disc(beacon, .136, .136, -.112, -.091, brass, 32);
  disc(beacon, .081, .081, -.092, .085, lens, 24);
  disc(beacon, .134, .117, .085, .108, brass, 32);
  for (const side of [-1, 1]) {
    cylinder(beacon, v(0, 0, side * .063), v(0, 0, side * .141), .092, .093, brass, 32);
    cylinder(beacon, v(0, 0, side * .140), v(0, 0, side * .160), .081, .071, lens, 32);
    for (const r of [.022, .042, .063]) {
      const rib = mesh(beacon, new T.TorusGeometry(r, .0036, 6, 28), lensRib, false);
      rib.position.z = side * .161;
    }
    cylinder(beacon, v(side * .105, -.094, 0), v(side * .105, .09, 0), .009, .009, brass, 10);
  }

  const roofProfile = [[0, 3.156], [.369, 3.156], [.402, 3.174], [.401, 3.192], [.337, 3.220],
    [.278, 3.257], [.212, 3.316], [.158, 3.377], [.105, 3.412], [.062, 3.427], [0, 3.427]];
  mesh(root, new T.LatheGeometry(roofProfile.map(([r, y]) => new T.Vector2(r, y)), octagon), teal);
  disc(root, .399, .404, 3.173, 3.190, copperTeal, octagon);
  for (let i = 0; i < octagon; i++) {
    const a = i * Math.PI / 4;
    const seam = new T.CatmullRomCurve3(roofProfile.slice(4, -1).map(([r, y]) => radial(a, r + .003, y)));
    mesh(root, new T.TubeGeometry(seam, 14, .005, 6), copperTeal);
  }
  disc(root, .059, .033, 3.418, 3.458, copperTeal, 24);
  disc(root, .013, .009, 3.454, 3.527, teal, 12);
  const finial = mesh(root, new T.SphereGeometry(.022, 16, 12), brass);
  finial.position.y = 3.530;

  return {
    root,
    animate(elapsedSeconds) {
      beacon.rotation.y = elapsedSeconds * .35 + .28;
    }
  };
}
