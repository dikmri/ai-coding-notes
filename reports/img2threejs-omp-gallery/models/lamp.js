export function createModel(T) {
  const root = new T.Group();
  root.name = 'Vermilion spring-arm lamp';
  const v = (x, y, z) => new T.Vector3(x, y, z);
  const up = v(0, 1, 0);
  const metal = (color, roughness, metalness) => new T.MeshStandardMaterial({ color, roughness, metalness });
  const enamel = new T.MeshPhysicalMaterial({ color: 0xda533e, roughness: .32, metalness: .26, clearcoat: .55, clearcoatRoughness: .24 });
  const coral = metal(0xb03f36, .36, .34);
  const edge = metal(0xf17c5a, .32, .40);
  const graphite = metal(0x303944, .52, .34);
  const graphiteLight = metal(0x4b575e, .42, .46);
  const rubber = metal(0x20252b, .84, .04);
  const brass = metal(0xb98c62, .36, .64);
  const reflector = metal(0xffc68d, .39, .58);
  const ceramic = metal(0xdfba90, .64, .05);
  const glow = new T.MeshStandardMaterial({ color: 0xffdfaa, emissive: 0xffad5d, emissiveIntensity: .48, roughness: .40 });

  function mesh(parent, geometry, material) {
    const m = new T.Mesh(geometry, material);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  function lathe(parent, profile, material, segments = 56) {
    return mesh(parent, new T.LatheGeometry(profile.map(([r, y]) => new T.Vector2(r, y)), segments), material);
  }
  function cylinder(parent, start, end, r0, r1, material, segments = 24) {
    const d = end.clone().sub(start);
    const m = mesh(parent, new T.CylinderGeometry(r1, r0, d.length(), segments), material);
    m.position.copy(start).lerp(end, .5);
    m.quaternion.setFromUnitVectors(up, d.normalize());
    return m;
  }
  function disc(parent, r0, r1, y0, y1, material, x = 0, z = 0, segments = 40) {
    return cylinder(parent, v(x, y0, z), v(x, y1, z), r0, r1, material, segments);
  }
  function ring(parent, radius, width, y, material, segments = 56) {
    const m = mesh(parent, new T.TorusGeometry(radius, width, 8, segments), material);
    m.rotation.x = Math.PI / 2;
    m.position.y = y;
    return m;
  }
  function tube(parent, curve, segments, r, material, sides = 7) {
    return mesh(parent, new T.TubeGeometry(curve, segments, r, sides), material);
  }

  // The platter has a rolled skirt and a separate, shallow upper pressing.
  lathe(root, [[0, .024], [.638, .024], [.683, .039], [.706, .062], [.708, .102], [.696, .120],
    [.658, .125], [.652, .163], [.638, .182], [.610, .192], [0, .192]], graphite);
  ring(root, .696, .006, .107, graphiteLight);
  ring(root, .608, .004, .192, graphiteLight);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4;
    disc(root, .093, .100, 0, .033, rubber, Math.cos(a) * .48, Math.sin(a) * .48, 16);
  }
  disc(root, .202, .192, .193, .237, graphiteLight);
  disc(root, .166, .15, .237, .263, graphite);
  disc(root, .108, .095, .261, .388, coral);
  disc(root, .11, .11, .266, .289, enamel);
  disc(root, .055, .052, .186, .211, graphiteLight, .308, .262, 24);
  disc(root, .040, .034, .211, .237, edge, .308, .262, 24);
  tube(root, new T.CatmullRomCurve3([
    v(-.34, .068, -.590), v(-.40, .039, -.696), v(-.565, .023, -.783), v(-.735, .021, -.721), v(-.817, .021, -.685)
  ]), 24, .014, rubber);
  cylinder(root, v(-.335, .077, -.576), v(-.366, .058, -.633), .028, .023, rubber);

  const shoulder = v(0, .390, 0);
  const elbow = v(-.59, 1.630, -.047);
  const wrist = v(.65, 2.782, .16);

  function pin(at, radius, depth) {
    const end = endOffset => at.clone().add(v(0, 0, endOffset));
    cylinder(root, end(-depth), end(depth), radius, radius, coral, 36);
    for (const side of [-1, 1]) {
      cylinder(root, end(side * depth), end(side * (depth + .012)), radius * .88, radius * .83, edge);
      cylinder(root, end(side * (depth + .012)), end(side * (depth + .023)), radius * .66, radius * .64, graphiteLight);
      cylinder(root, end(side * (depth + .023)), end(side * (depth + .033)), radius * .31, radius * .33, brass, 18);
      const slot = mesh(root, new T.BoxGeometry(radius * .38, .008, .002), graphite);
      slot.position.copy(end(side * (depth + .034)));
      slot.rotation.z = .5;
    }
  }

  function link(a, b, width, turns) {
    const length = a.distanceTo(b);
    const half = length / 2 - .036;
    const radius = width * .48;
    const part = new T.Group();
    part.position.copy(a).lerp(b, .5);
    part.quaternion.setFromUnitVectors(up, b.clone().sub(a).normalize());
    root.add(part);

    const outline = new T.Shape();
    outline.moveTo(radius, -half);
    outline.lineTo(radius, half);
    outline.absarc(0, half, radius, 0, Math.PI, false);
    outline.lineTo(-radius, -half);
    outline.absarc(0, -half, radius, Math.PI, Math.PI * 2, false);
    const rail = new T.ExtrudeGeometry(outline, {
      depth: .055, bevelEnabled: true, bevelSegments: 2, bevelSize: .008, bevelThickness: .008, curveSegments: 8
    });
    for (const side of [-1, 1]) {
      mesh(part, rail, enamel).position.set(.076 * side, 0, -.0275);
    }

    const springHalf = half * .71;
    class Coil extends T.Curve {
      constructor(depth) {
        super();
        this.depth = depth;
      }
      getPoint(t, target = new T.Vector3()) {
        const a = t * turns * Math.PI * 2;
        const radius = .039 * Math.min(1, t * 20, (1 - t) * 20);
        return target.set(Math.cos(a) * radius, (2 * t - 1) * springHalf, this.depth + Math.sin(a) * radius);
      }
    }
    for (const face of [-1, 1]) {
      const depth = face * .104;
      tube(part, new Coil(depth), turns * 7, .010, brass, 6);
    }
    for (const tip of [-1, 1]) {
      const anchor = tip * (half - .043);
      cylinder(part, v(-.080, anchor, 0), v(.080, anchor, 0), .029, .029, coral, 14);
      cylinder(part, v(0, anchor, -.104), v(0, anchor, .104), .021, .021, graphiteLight, 12);
      for (const depth of [-.104, .104]) {
        cylinder(part, v(0, tip * springHalf, depth), v(0, anchor, depth), .013, .013, brass, 12);
      }
    }
  }
  link(shoulder, elbow, .073, 17);
  link(elbow, wrist, .062, 21);
  pin(shoulder, .100, .112);
  pin(elbow, .105, .110);
  pin(wrist, .091, .090);

  // Rotation is about the wrist rather than the center of the shade.
  const swivel = new T.Group();
  swivel.position.copy(wrist);
  swivel.quaternion.setFromUnitVectors(up, v(-.29, .775, -.56).normalize());
  root.add(swivel);
  const head = new T.Group();
  swivel.add(head);
  disc(head, .051, .066, -.162, -.046, graphiteLight, 0, 0, 28);
  disc(head, .071, .071, -.173, -.141, brass, 0, 0, 32);
  const shade = new T.Group();
  shade.position.y = -.406;
  head.add(shade);
  lathe(shade, [[.468, -.077], [.469, -.049], [.451, -.005], [.409, .058], [.340, .127], [.263, .176],
    [.172, .205], [.107, .209], [.098, .249], [.082, .271], [0, .271]], enamel);
  lathe(shade, [[0, .198], [.103, .198], [.171, .184], [.250, .157], [.327, .106], [.394, .042],
    [.439, -.020], [.453, -.050], [.453, -.077]], reflector);
  ring(shade, .460, .013, -.074, edge);
  ring(shade, .092, .005, .250, coral, 32);
  ring(shade, .097, .004, .231, coral, 32);
  disc(shade, .071, .065, .023, .204, ceramic, 0, 0, 24);
  const bulb = mesh(shade, new T.SphereGeometry(1, 28, 14), glow);
  bulb.scale.set(.120, .077, .120);
  bulb.position.y = .008;
  bulb.castShadow = false;

  return {
    root,
    animate(elapsedSeconds) {
      head.rotation.x = Math.sin(elapsedSeconds * .90) * .095;
      head.rotation.z = Math.sin(elapsedSeconds * .43) * .055;
    }
  };
}
