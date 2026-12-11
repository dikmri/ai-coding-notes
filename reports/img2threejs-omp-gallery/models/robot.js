export function createModel(T) {
  const root = new T.Group();
  root.name = 'Mugi · enamel toy robot';
  const enamel = (color, roughness = 0.37) => new T.MeshPhysicalMaterial({ color, roughness, metalness: 0.26, clearcoat: 0.42, clearcoatRoughness: 0.32 });
  const standard = (color, roughness, metalness = 0) => new T.MeshStandardMaterial({ color, roughness, metalness });
  const mustard = enamel(0xd7a13c);
  const edgeGold = enamel(0xa96c29, 0.49);
  const lightGold = enamel(0xefd085, 0.47);
  const navy = enamel(0x233b4a, 0.43);
  const blueGray = standard(0x536d76, 0.46, 0.32);
  const black = standard(0x15232c, 0.62);
  const steel = standard(0xadbbb3, 0.31, 0.61);
  const mint = enamel(0x84cdb1, 0.32);
  mint.emissive.setHex(0x326f5b);
  mint.emissiveIntensity = 0.19;
  const ivory = enamel(0xd3e3c8, 0.43);
  const coral = enamel(0xd37253, 0.34);

  function at(parent, x, y, z) {
    const group = new T.Group();
    group.position.set(x, y, z);
    parent.add(group);
    return group;
  }
  function part(parent, geometry, material, x, y, z) {
    const object = new T.Mesh(geometry, material);
    object.castShadow = object.receiveShadow = true;
    object.position.set(x, y, z);
    parent.add(object);
    return object;
  }
  const rounds = new Map();
  function rounded(parent, w, h, d, radius, bevel, material, x, y, z) {
    const key = `${w}/${h}/${d}/${radius}/${bevel}`;
    let geometry = rounds.get(key);
    if (!geometry) {
      const a = w / 2 - bevel, b = h / 2 - bevel;
      const r = Math.min(radius, a, b);
      const shape = new T.Shape();
      shape.moveTo(-a + r, -b);
      shape.lineTo(a - r, -b);
      shape.quadraticCurveTo(a, -b, a, -b + r);
      shape.lineTo(a, b - r);
      shape.quadraticCurveTo(a, b, a - r, b);
      shape.lineTo(-a + r, b);
      shape.quadraticCurveTo(-a, b, -a, b - r);
      shape.lineTo(-a, -b + r);
      shape.quadraticCurveTo(-a, -b, -a + r, -b);
      geometry = new T.ExtrudeGeometry(shape, {
        depth: d - 2 * bevel, bevelEnabled: true, bevelSegments: 3,
        bevelSize: bevel, bevelThickness: bevel, curveSegments: 5,
      });
      geometry.translate(0, 0, -d / 2 + bevel);
      rounds.set(key, geometry);
    }
    return part(parent, geometry, material, x, y, z);
  }
  const cylinders = new Map();
  function cylinder(parent, top, bottom, depth, material, x, y, z, segments = 24) {
    const key = `${top}/${bottom}/${depth}/${segments}`;
    let geometry = cylinders.get(key);
    if (!geometry) {
      geometry = new T.CylinderGeometry(top, bottom, depth, segments);
      cylinders.set(key, geometry);
    }
    return part(parent, geometry, material, x, y, z);
  }
  function disc(parent, radius, depth, material, x, y, z, segments) {
    const object = cylinder(parent, radius, radius, depth, material, x, y, z, segments);
    object.rotation.x = Math.PI / 2;
    return object;
  }
  const sphere = new T.SphereGeometry(1, 20, 12);
  function ellipsoid(parent, sx, sy, sz, material, x, y, z) {
    const object = part(parent, sphere, material, x, y, z);
    object.scale.set(sx, sy, sz);
    return object;
  }
  function ring(parent, radius, tube, material, x, y, z, segments = 32) {
    return part(parent, new T.TorusGeometry(radius, tube, 8, segments), material, x, y, z);
  }
  function screw(parent, x, y, z, angle = 0.68) {
    disc(parent, 0.029, 0.010, edgeGold, x, y, z, 12);
    disc(parent, 0.022, 0.013, steel, x, y, z + 0.004, 12);
    rounded(parent, 0.030, 0.006, 0.005, 0.002, 0.001, black, x, y, z + 0.011).rotation.z = angle;
  }

  for (const side of [-1, 1]) {
    const foot = at(root, side * 0.403, 0, 0.075);
    foot.rotation.y = side * 0.106;
    rounded(foot, 0.635, 0.144, 0.865, 0.085, 0.031, navy, 0, 0.072, 0.073);
    rounded(foot, 0.611, 0.194, 0.828, 0.101, 0.058, mustard, 0, 0.232, 0.065);
    rounded(foot, 0.485, 0.036, 0.026, 0.012, 0.006, blueGray, 0, 0.087, 0.500);
    for (const x of [-0.14, 0, 0.14]) {
      rounded(foot, 0.072, 0.021, 0.062, 0.008, 0.005, edgeGold, x, 0.333, 0.309);
    }
    rounded(foot, 0.283, 0.101, 0.039, 0.023, 0.009, edgeGold, 0, 0.212, -0.340);
    cylinder(foot, 0.179, 0.196, 0.097, black, 0, 0.364, -0.056);
    cylinder(foot, 0.161, 0.161, 0.030, steel, 0, 0.402, -0.056);
    rounded(foot, 0.405, 0.344, 0.438, 0.067, 0.038, navy, 0, 0.550, -0.056);
    rounded(foot, 0.282, 0.137, 0.049, 0.039, 0.013, blueGray, 0, 0.535, 0.159);
    rounded(foot, 0.175, 0.033, 0.026, 0.010, 0.006, black, 0, 0.544, 0.189);
  }

  rounded(root, 1.098, 0.247, 0.700, 0.104, 0.046, navy, 0, 0.788, 0);
  rounded(root, 1.061, 0.060, 0.665, 0.075, 0.016, black, 0, 0.908, 0);
  rounded(root, 0.584, 0.029, 0.041, 0.010, 0.007, blueGray, 0, 0.785, 0.347);
  const body = at(root, 0, 1.335, 0);
  body.name = 'Pressed enamel body';
  rounded(body, 1.365, 0.884, 0.730, 0.123, 0.087, mustard, 0, 0, 0);
  rounded(body, 1.288, 0.802, 0.188, 0.107, 0.046, edgeGold, 0, 0.009, -0.294);
  rounded(body, 1.147, 0.687, 0.074, 0.080, 0.024, mustard, 0, 0.004, -0.374);
  rounded(body, 1.062, 0.584, 0.092, 0.095, 0.035, edgeGold, 0, 0.012, 0.348);
  rounded(body, 0.986, 0.518, 0.083, 0.084, 0.033, navy, 0, 0.012, 0.382);
  rounded(body, 0.894, 0.422, 0.028, 0.060, 0.010, blueGray, 0, 0.011, 0.421);
  rounded(body, 0.872, 0.398, 0.033, 0.053, 0.011, navy, 0, 0.011, 0.431);

  const dial = at(body, -0.241, 0.012, 0.453);
  disc(dial, 0.142, 0.029, black, 0, 0, 0);
  disc(dial, 0.121, 0.024, steel, 0, 0, 0.016);
  ellipsoid(dial, 0.106, 0.106, 0.027, mint, 0, 0, 0.026);
  for (let i = 0; i < 7; i++) {
    const angle = (-118 + i * (236 / 6)) * Math.PI / 180;
    const x = Math.sin(angle) * 0.078, y = Math.cos(angle) * 0.078;
    const tick = rounded(dial, 0.008, i % 3 === 0 ? 0.019 : 0.013, 0.005, 0.002, 0.001, navy, x, y, 0.046);
    tick.rotation.z = -angle;
  }
  const needle = rounded(dial, 0.011, 0.075, 0.008, 0.003, 0.001, navy, 0.024, 0.023, 0.055);
  needle.rotation.z = -0.81;
  disc(dial, 0.017, 0.011, coral, 0, 0, 0.056, 16);
  for (const y of [0.095, 0.014, -0.067]) {
    rounded(body, 0.340, 0.042, 0.016, 0.015, 0.005, black, 0.165, y, 0.449);
    rounded(body, 0.294, 0.009, 0.010, 0.003, 0.002, blueGray, 0.159, y + 0.008, 0.459);
  }
  disc(body, 0.018, 0.011, coral, 0.269, -0.133, 0.453, 14);
  disc(body, 0.018, 0.011, ivory, 0.324, -0.133, 0.453, 14);
  screw(body, -0.547, -0.303, 0.358, -0.5);
  screw(body, 0.547, -0.303, 0.358, 0.45);

  const maintenance = at(body, 0, 0.003, -0.398);
  maintenance.rotation.y = Math.PI;
  rounded(maintenance, 0.763, 0.486, 0.041, 0.082, 0.013, navy, 0, 0, 0.019);
  rounded(maintenance, 0.638, 0.313, 0.018, 0.040, 0.006, blueGray, 0, 0.022, 0.045);
  rounded(maintenance, 0.608, 0.283, 0.022, 0.035, 0.006, navy, 0, 0.022, 0.049);
  for (const x of [-0.2, -0.12, -0.04, 0.04, 0.12, 0.2]) {
    rounded(maintenance, 0.034, 0.142, 0.007, 0.013, 0.002, black, x, 0.025, 0.064);
  }
  screw(maintenance, -0.296, -0.162, 0.043);
  screw(maintenance, 0.296, -0.162, 0.043, -0.42);
  rounded(maintenance, 0.196, 0.057, 0.014, 0.011, 0.004, lightGold, 0, -0.168, 0.043);
  for (const x of [-0.058, 0, 0.058]) disc(maintenance, 0.010, 0.007, black, x, -0.168, 0.052, 12);

  const arms = [];
  for (const side of [-1, 1]) {
    const shoulder = at(root, side * 0.740, 1.608, 0);
    shoulder.name = side === 1 ? 'Right shoulder' : 'Left shoulder';
    const bearing = cylinder(shoulder, 0.176, 0.176, 0.214, black, -side * 0.035, -0.019, 0);
    bearing.rotation.z = Math.PI / 2;
    rounded(shoulder, 0.374, 0.338, 0.458, 0.090, 0.040, mustard, side * 0.044, -0.114, 0);
    const cap = at(shoulder, side * 0.232, -0.111, 0);
    cap.rotation.y = side * Math.PI / 2;
    disc(cap, 0.112, 0.028, edgeGold, 0, 0, 0);
    disc(cap, 0.085, 0.025, navy, 0, 0, 0.016);
    screw(cap, 0, 0, 0.030);
    const elbow = at(shoulder, side * 0.038, -0.288, 0.002);
    elbow.name = 'Elbow hinge';
    ellipsoid(elbow, 0.129, 0.141, 0.151, black, 0, -0.026, 0);
    disc(elbow, 0.084, 0.021, steel, 0, -0.012, 0.153, 20);
    disc(elbow, 0.056, 0.014, navy, 0, -0.012, 0.168, 20);
    rounded(elbow, 0.305, 0.269, 0.365, 0.072, 0.035, mustard, 0, -0.205, 0.012);
    rounded(elbow, 0.232, 0.044, 0.029, 0.013, 0.006, edgeGold, 0, -0.273, 0.182);
    cylinder(elbow, 0.120, 0.109, 0.059, steel, 0, -0.355, 0.013);
    const hand = at(elbow, 0, -0.391, 0.012);
    rounded(hand, 0.239, 0.109, 0.256, 0.039, 0.021, navy, 0, -0.020, 0);
    for (const x of [-0.078, 0, 0.078]) {
      const finger = rounded(hand, 0.068, x === 0 ? 0.110 : 0.093, 0.220, 0.025, 0.012, navy, x, -0.076, 0.005);
      finger.rotation.z = -x * 0.80;
      rounded(hand, 0.040, 0.012, 0.019, 0.004, 0.003, blueGray, x, -0.075, 0.113);
    }
    const thumb = rounded(hand, 0.072, 0.109, 0.174, 0.022, 0.015, navy, -side * 0.114, -0.047, 0.027);
    thumb.rotation.z = -side * 0.44;
    arms.push({ shoulder, elbow, hand, side });
  }

  cylinder(root, 0.230, 0.254, 0.087, edgeGold, 0, 1.775, 0);
  cylinder(root, 0.154, 0.154, 0.176, black, 0, 1.853, 0);
  for (const y of [1.822, 1.868, 1.913]) cylinder(root, 0.174, 0.174, 0.022, steel, 0, y, 0);
  const head = at(root, 0, 1.914, 0.002);
  head.name = 'Television head and aerial';
  rounded(head, 1.847, 1.066, 0.838, 0.200, 0.109, mustard, 0, 0.493, 0);
  rounded(head, 1.719, 0.933, 0.195, 0.166, 0.053, edgeGold, 0, 0.502, -0.352);
  rounded(head, 1.555, 0.793, 0.095, 0.134, 0.035, mustard, 0, 0.499, -0.433);
  rounded(head, 1.654, 0.882, 0.115, 0.165, 0.041, edgeGold, 0, 0.485, 0.405);
  rounded(head, 1.580, 0.813, 0.112, 0.159, 0.041, navy, 0, 0.485, 0.440);
  rounded(head, 1.461, 0.705, 0.038, 0.125, 0.015, blueGray, 0, 0.486, 0.490);
  rounded(head, 1.425, 0.674, 0.043, 0.113, 0.016, navy, 0, 0.489, 0.496);
  for (const side of [-1, 1]) {
    const eye = at(head, 0.346 * side, 0.521, 0.522);
    disc(eye, 0.224, 0.033, black, 0, 0, 0.001, 36);
    disc(eye, 0.199, 0.043, steel, 0, 0, 0.023, 36);
    disc(eye, 0.168, 0.025, navy, 0, 0, 0.044, 36);
    ellipsoid(eye, 0.158, 0.158, 0.039, mint, 0, 0, 0.052);
    ring(eye, 0.116, 0.006, ivory, 0, 0, 0.081);
    ellipsoid(eye, 0.058, 0.061, 0.016, navy, 0, 0, 0.091);
    ellipsoid(eye, 0.030, 0.029, 0.006, ivory, -0.057, 0.068, 0.087);
    screw(head, side * 0.778, 0.178, 0.411, side * 0.62);
    const ear = at(head, 0.907 * side, 0.490, -0.014);
    ear.rotation.y = side * Math.PI / 2;
    disc(ear, 0.229, 0.121, navy, 0, 0, 0.005, 32);
    disc(ear, 0.171, 0.025, steel, 0, 0, 0.072, 32);
    disc(ear, 0.153, 0.030, blueGray, 0, 0, 0.090, 32);
    disc(ear, 0.127, 0.026, black, 0, 0, 0.106, 32);
    disc(ear, 0.096, 0.030, mustard, 0, 0, 0.124, 32);
    disc(ear, 0.032, 0.012, edgeGold, 0, 0, 0.142, 16);
  }
  const smile = new T.QuadraticBezierCurve3(new T.Vector3(-0.123, 0.338, 0.521), new T.Vector3(0, 0.220, 0.528), new T.Vector3(0.123, 0.338, 0.521));
  part(head, new T.TubeGeometry(smile, 18, 0.031, 8, false), black, 0, 0, 0);
  part(head, new T.TubeGeometry(smile, 18, 0.010, 8, false), lightGold, 0, -0.002, 0.026);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) disc(head, 0.012, 0.008, blueGray, side * (0.487 + 0.038 * i), 0.279, 0.522, 12);
  }

  const headBack = at(head, 0, 0.506, -0.48);
  headBack.rotation.y = Math.PI;
  disc(headBack, 0.246, 0.034, navy, 0, 0, 0.018, 36);
  ring(headBack, 0.201, 0.009, steel, 0, 0, 0.035);
  for (let row = -2; row <= 2; row++) {
    const span = 2 - Math.max(0, Math.abs(row) - 1);
    for (let column = -span; column <= span; column++) {
      disc(headBack, 0.019, 0.005, black, column * 0.066, row * 0.059, 0.038, 12);
    }
  }
  for (const x of [-0.650, 0.650]) {
    screw(headBack, x, 0.246, 0.002, 0.49);
    screw(headBack, x, -0.246, 0.002, -0.49);
  }
  for (const x of [-0.161, 0.161]) rounded(headBack, 0.119, 0.030, 0.012, 0.011, 0.003, edgeGold, x, -0.287, 0.008);

  cylinder(head, 0.110, 0.145, 0.064, navy, -0.020, 1.036, -0.040, 24);
  cylinder(head, 0.086, 0.094, 0.033, steel, -0.020, 1.080, -0.040);
  const antenna = at(head, -0.020, 1.087, -0.040);
  antenna.rotation.z = -0.180;
  cylinder(antenna, 0.035, 0.043, 0.149, black, 0, 0.073, 0, 16);
  cylinder(antenna, 0.027, 0.030, 0.256, steel, 0, 0.188, 0, 16);
  ellipsoid(antenna, 0.107, 0.105, 0.106, coral, 0, 0.320, 0);
  cylinder(antenna, 0.046, 0.055, 0.045, edgeGold, 0, 0.229, 0, 20);

  function animate(elapsed) {
    const cycle = (elapsed + 2) % 9;
    const lift = Math.max(0, Math.min(1, cycle - 3.15, 6.5 - cycle));
    const hello = lift * lift * (3 - 2 * lift);
    head.rotation.y = 0.105 * Math.sin(elapsed * 0.92);
    head.rotation.z = -0.055 + 0.045 * Math.sin(elapsed * 1.18) - 0.105 * hello;
    head.rotation.x = 0.026 * Math.sin(elapsed * 1.25);
    antenna.rotation.z = -0.180 + Math.sin(elapsed * 4.1) * 0.025 * hello;
    for (const { shoulder, elbow, hand, side } of arms) {
      const wave = side === 1 ? hello : 0;
      shoulder.rotation.z = side * (0.20 + 0.046 * Math.sin(elapsed * 1.46 + side)) + 1.36 * wave;
      shoulder.rotation.x = -0.045 + 0.035 * Math.sin(elapsed * 1.19 + side) - 0.17 * wave;
      elbow.rotation.z = side * 0.09 + wave * (0.98 + 0.26 * Math.sin(elapsed * 8.1));
      elbow.rotation.x = -0.19 - 0.16 * wave;
      hand.rotation.z = wave * 0.13 * Math.sin(elapsed * 8.1 + 0.4);
    }
  }
  animate(0);
  return { root, animate };
}
