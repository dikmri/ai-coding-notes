const lerp = (a, b, t) => a + (b - a) * t;
const along = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));

function place(T, parent, position) {
  const group = new T.Group();
  group.position.set(...position);
  parent.add(group);
  return group;
}

function limbFrame(T, parent, a, b, t) {
  const group = place(T, parent, along(a, b, t));
  const axis = new T.Vector3(...a).sub(new T.Vector3(...b)).normalize();
  group.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), axis);
  return group;
}

function surface(ctx, material, rows) {
  const { T, root } = ctx;
  const width = rows[0].length;
  const indices = [];
  for (let r = 1; r < rows.length; r++) {
    for (let c = 1; c < width; c++) {
      const i = (r - 1) * width + c - 1;
      indices.push(i, i + 1, i + width, i + 1, i + 1 + width, i + width);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(rows.flat(2), 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  root.add(new T.Mesh(geometry, material));
}

function panel(ctx, material, rows) {
  surface(ctx, material, rows.map(([y, left, right, centerZ, edgeZ]) =>
    Array.from({ length: 11 }, (_, i) => {
      const t = i / 10;
      return [lerp(left, right, t), y, lerp(centerZ, edgeZ, (2 * t - 1) ** 2)];
    })));
}

function webbing(ctx, material, path, width) {
  surface(ctx, material, path.map(([x, y, z], i) => {
    const a = path[Math.max(0, i - 1)];
    const b = path[Math.min(path.length - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const scale = width / (2 * Math.hypot(dx, dy) || 2);
    const u = dx || dy ? -dy * scale : width / 2;
    const v = dx * scale;
    return [[x + u, y + v, z], [x - u, y - v, z]];
  }));
}

// Interpolate the base torso profiles so appliqués follow the clothed silhouette.
function fitTorso(d) {
  const { h, top, waist, hip, shoulder, hipW, chestD } = d;
  const chest = lerp(waist, top, .60);
  const sway = d.asym ?? 0;
  const rows = [
    [lerp(hip, waist, .13), hipW * .92, chestD * .83, 0, sway * .045],
    [waist, hipW * .88, chestD * .81, 0, 0],
    [lerp(waist, chest, .48), shoulder * .81, chestD * .95, .016, 0],
    [chest, shoulder * .92, chestD, .012, 0],
    [top - .055, shoulder * .97, chestD * .83, -.027, -sway * .065],
    [top, shoulder * .82, chestD * .72, -.032, -sway * .065],
    [top + .052, h * .238, h * .176, -.025, -sway * .065],
  ];
  return (x, y = chest) => {
    let i = 1;
    while (i < rows.length - 1 && y > rows[i][0]) i++;
    const [ya, wa, da, za, xa] = rows[i - 1];
    const [yb, wb, db, zb, xb] = rows[i];
    const t = Math.min(1, Math.max(0, (y - ya) / (yb - ya)));
    const u = (x - lerp(xa, xb, t)) / lerp(wa, wb, t);
    return lerp(za, zb, t) + lerp(da, db, t) * Math.sqrt(Math.max(.014, 1 - u * u));
  };
}

function fittedPatch(ctx, material, fit, points, lift) {
  const { T, root } = ctx;
  const face = points.map(([x, y]) => new T.Vector2(x, y));
  const indices = T.ShapeUtils.triangulateShape(face, []).flat();
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(
    face.flatMap(({ x, y }) => [x, y, fit(x, y) + lift]), 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  root.add(new T.Mesh(geometry, material));
}

function dressRen(ctx) {
  const { T, root, d, kit } = ctx;
  const { mat, box, tube, rings } = kit;
  const slate = mat(0x334651, { roughness: .85 });
  const teal = mat(0x266f73, { roughness: .84, side: T.DoubleSide });
  const storm = mat(0x172b32, { roughness: .93, side: T.DoubleSide });
  const web = mat(0x344048, { roughness: .95, side: T.DoubleSide });
  const cord = mat(0x83c1b4);
  const cream = mat(0xf0dfb8, { roughness: .57 });
  const metal = mat(0x74838b, { roughness: .43, metalness: .36 });
  const glass = mat(0x24565c, { roughness: .2, metalness: .58 });
  const neck = d.top - .025;
  const vestTop = d.top - .105;
  const hem = d.waist - .08;
  const cz = d.chestD;
  const fit = fitTorso(d);

  // A padded hood folds back into the yoke, with its collar standing at the neck.
  rings(root, slate, [[neck - .24, .12, .062, -cz * .94],
    [neck - .17, d.shoulder * .58, .13, -cz * 1.09],
    [neck - .05, d.shoulder * .62, .14, -cz * .91],
    [neck + .075, .155, .14, -cz * .47], [neck + .086, .146, .132, -cz * .47]], 20);
  tube(root, teal, [[-.143, neck + .074, -.02], [-.145, neck + .03, .087],
    [-.09, neck - .025, .134], [.09, neck - .025, .134], [.145, neck + .03, .087],
    [.143, neck + .074, -.02]], .021);
  const zipRows = [hem, d.waist, d.waist + .13, lerp(d.waist, d.top, .60), vestTop, neck];
  panel(ctx, storm, zipRows.map(y => [y, -.062, .043, fit(0, y) + .020, fit(.057, y) + .020]));
  tube(root, cord, zipRows.map(y => [-.008, y, fit(-.008, y) + .029]), .008);
  box(root, metal, [-.008, vestTop - .056, fit(-.008, vestTop - .056) + .048], [.024, .054, .018], .007);
  for (let i = 0; i < 2; i++) {
    const sign = i * 2 - 1;
    const x = sign * d.shoulder * .57;
    const y = d.waist + .13;
    fittedPatch(ctx, teal, fit, [[x - sign * .083, y + .027], [x + sign * .08, y + .069],
      [x + sign * .07, y - .077], [x - sign * .049, y - .079]], .027);
    const pocket = [[x - sign * .061, y + .031], [x, y + .046], [x + sign * .064, y + .061]];
    tube(root, storm, pocket.map(([px, py]) => [px, py, fit(px, py) + .029]), .011);
    const gaiter = limbFrame(T, root, d.knees[i], d.ankles[i], .92);
    rings(gaiter, storm, [[-.047, .113, .127], [.025, .117, .123], [.065, .108, .105]], 12);
    box(gaiter, teal, [0, .018, .122], [.126, .036, .022], .008);
  }

  const packY = lerp(d.waist, d.top, .48);
  const packZ = -cz - .14;
  box(root, slate, [0, packY, packZ], [d.shoulder * 1.39, (d.top - d.waist) * .98, .29], .081);
  box(root, teal, [0, packY + .15, packZ - .118], [d.shoulder * 1.34, .26, .117], .045);
  box(root, storm, [0, packY - .116, packZ - .13], [d.shoulder * 1.12, .245, .095], .032);
  box(root, cord, [0, packY - .087, packZ - .181], [.176, .021, .009], .004);
  for (const sign of [-1, 1]) {
    const x = sign * d.shoulder * .58;
    const strap = [[x, d.waist - .02], [x * .94, d.waist + .23], [x * 1.04, vestTop]];
    webbing(ctx, web, [...strap.map(([px, py]) => [px, py, fit(px, py) + .040]),
      [x * 1.08, d.top + .014, fit(x, d.top) + .028],
      [x * .99, d.top + .049, -.005], [x * .91, d.top + .013, -cz * .67],
      [x * .91, d.top - .103, packZ]], .089);
    box(root, metal, [x * .94, d.waist + .233, fit(x * .94, d.waist + .233) + .057], [.096, .047, .032], .008);
  }
  const cameraY = d.waist - .04;
  const cameraZ = cz + .128;
  const camera = place(T, root, [.026, cameraY, cameraZ]);
  camera.rotation.z = -.088;
  const cameraHalf = .179;
  for (const sign of [-1, 1]) {
    const x = sign * d.shoulder * .40;
    tube(root, storm, [[x, neck - .045, fit(x, neck - .045) + .027],
      [x * 1.37, d.waist + .22, fit(x * 1.37, d.waist + .22) + .055],
      [.028 + sign * cameraHalf, cameraY + .067, cameraZ]], .013);
  }
  box(camera, cream, [0, 0, 0], [.36, .21, .146], .025);
  box(camera, storm, [.123, -.012, .068], [.086, .16, .03], .013);
  box(camera, cream, [-.048, .115, -.014], [.108, .055, .116], .013);
  box(camera, metal, [.119, .116, -.006], [.055, .019, .058], .006);
  box(camera, glass, [-.133, .063, .073], [.043, .032, .015], .006);
  const lens = place(T, camera, [-.032, -.013, .070]);
  lens.rotation.x = Math.PI / 2;
  rings(lens, storm, [[0, .083, .083], [.035, .092, .092], [.092, .083, .083],
    [.131, .091, .091], [.154, .086, .086]], 18);
  rings(lens, metal, [[.116, .092, .092], [.126, .092, .092]], 18);
  rings(lens, glass, [[.156, .063, .063], [.16, .051, .051]], 18);
}

function dressNoa(ctx) {
  const { T, root, d, kit } = ctx;
  const { mat, box, rings, tube } = kit;
  const ivory = mat(0xf1e5d0, { roughness: .76, side: T.DoubleSide });
  const wine = mat(0x5d303a, { roughness: .88, side: T.DoubleSide });
  const fold = mat(0x48232d, { roughness: .9, side: T.DoubleSide });
  const piping = mat(0x6d424b, { roughness: .9 });
  const horn = mat(0x272125, { roughness: .6 });
  const brass = mat(0xb99861, { roughness: .46, metalness: .44 });
  const cover = mat(0x345650, { roughness: .85 });
  const fit = fitTorso(d);
  const neck = d.top - .021;
  const buttonY = d.waist + .04;
  const w = d.shoulder * .43;

  const shirtRows = [[buttonY - .027, .055], [d.waist + .167, .082],
    [lerp(d.waist, d.top, .6), .119], [d.top - .107, .112], [d.top - .054, .095], [neck + .027, .081]];
  panel(ctx, ivory, shirtRows.map(([y, r]) => [y, -r, r, fit(0, y) + .017, fit(r, y) + .017]));
  rings(root, ivory, [[neck + .003, .118, .117], [neck + .06, .111, .107],
    [neck + .09, .112, .109]], 20);
  const pinY = neck - .022;
  tube(root, brass, [[-.026, pinY, fit(-.026, pinY) + .029], [.019, pinY, fit(.019, pinY) + .029]], .008);
  for (const sign of [-1, 1]) {
    fittedPatch(ctx, fold, fit, [[sign * .029, buttonY - .061], [sign * .14, d.top - .285],
      [sign * w * 1.14, d.top - .143], [sign * w * .79, d.top - .103],
      [sign * .08, neck - .007]], .040);
    fittedPatch(ctx, wine, fit, [[sign * .031, buttonY - .045], [sign * .101, d.top - .292],
      [sign * w * 1.08, d.top - .162], [sign * w * .72, d.top - .153],
      [sign * w * .79, d.top - .113], [sign * .081, neck - .009]], .049);
    const x = sign * d.shoulder * .50;
    const pocket = d.waist - .052;
    tube(root, piping, [[x - .067, pocket - sign * .013, fit(x - .067, pocket - sign * .013) + .014],
      [x, pocket, fit(x, pocket) + .014], [x + .067, pocket + sign * .013, fit(x + .067, pocket + sign * .013) + .014]], .009);
  }
  tube(root, fold, [[.022, lerp(d.hip, d.waist, .15), fit(.022, lerp(d.hip, d.waist, .15)) + .012],
    [.023, buttonY - .12, fit(.023, buttonY - .12) + .012], [.025, buttonY + .017, fit(.025, buttonY + .017) + .014]], .010);
  for (const y of [buttonY, buttonY - .106]) {
    box(root, horn, [.035, y, fit(.035, y) + .023], [.036, .036, .021], .011);
  }
  const hem = d.hip * (1 - NOA_SKIRT);
  const skirtFront = (x, y) => {
    const t = (y - hem) / ((d.hip - hem) * .34);
    const radius = d.hipW * lerp(1 + NOA_SKIRT * .62, 1.16, t);
    return d.chestD * lerp(1 + NOA_SKIRT * .42, 1.10, t) * Math.sqrt(1 - (x / radius) ** 2);
  };
  fittedPatch(ctx, fold, skirtFront, [[.102, hem + .007], [.186, hem + .007], [.147, hem + .196]], .016);
  tube(root, piping, [[.102, hem + .008, skirtFront(.102, hem + .008) + .020],
    [.124, hem + .098, skirtFront(.124, hem + .098) + .020],
    [.147, hem + .195, skirtFront(.147, hem + .195) + .020]], .007);
  for (let i = 0; i < 2; i++) {
    const cuff = limbFrame(T, root, d.elbows[i], d.wrists[i], .95);
    rings(cuff, ivory, [[-.018, .073, .075], [0, .077, .078], [.023, .079, .081]], 16);
    rings(cuff, wine, [[.019, .084, .087], [.055, .087, .089], [.073, .084, .086]], 16);
    box(cuff, horn, [0, .044, .087], [.022, .022, .015], .006);
  }

  const [wx, wy, wz] = d.wrists[1];
  const sign = Math.sign(wx);
  const notebook = place(T, root, [wx - sign * .077, wy - .078, wz + .095]);
  notebook.rotation.set(-.08, sign * .37, -sign * .22);
  box(notebook, ivory, [0, 0, 0], [.253, .365, .05], .014);
  box(notebook, cover, [0, 0, -.028], [.278, .385, .014], .007);
  box(notebook, cover, [0, 0, .029], [.278, .385, .016], .007);
  box(notebook, cover, [-.132, 0, 0], [.024, .385, .069], .01);
  box(notebook, horn, [.087, 0, .038], [.022, .388, .008], .004);
  box(notebook, brass, [-.037, .102, .039], [.112, .016, .008], .004);
  box(notebook, brass, [-.058, .075, .039], [.069, .011, .008], .003);
}

function dressIsaac(ctx) {
  const { T, root, d, kit } = ctx;
  const { mat, box, tube, rings, sphere, prism } = kit;
  const canvas = mat(0x78856a, { roughness: .98, side: T.DoubleSide });
  const binding = mat(0x465745, { roughness: .94, side: T.DoubleSide });
  const pocket = mat(0x899577, { roughness: .94 });
  const ochre = mat(0xba813f, { roughness: .92 });
  const stitch = mat(0xc2bb91, { roughness: .92 });
  const brass = mat(0xae925e, { roughness: .51, metalness: .33 });
  const steel = mat(0x7c8280, { roughness: .53, metalness: .35 });
  const terracotta = mat(0xa6533b, { roughness: .95 });
  const clayLip = mat(0xd78c63, { roughness: .94 });
  const soil = mat(0x49342c, { roughness: 1 });
  const leaves = [mat(0x557c3e, { roughness: .94 }), mat(0x8fa953, { roughness: .89 })];
  const cz = d.chestD;
  const fit = fitTorso(d);
  const bibTop = d.top - .179;
  const waist = d.waist + .012;
  const knee = (d.knees[0][1] + d.knees[1][1]) * .5;
  const hem = lerp(knee, d.hip, .39);
  const hemZ = Math.max(cz * .85, d.knees[0][2] + .141, d.knees[1][2] + .141);
  const apron = d.hipW * .85;
  const bib = d.shoulder * .51;

  const bibEdge = fit(bib, bibTop) + .039;
  const bibFront = fit(0, bibTop) + .04;
  const waistEdge = fit(apron, waist) + .04;
  const waistFront = fit(0, waist) + .048;
  panel(ctx, canvas, [[hem, -apron * .88, apron * .88, hemZ + .04, hemZ],
    [hem + .08, -apron, apron, hemZ + .047, hemZ - .005],
    [d.hip, -apron * 1.07, apron * 1.07, cz + .047, cz * .65],
    [waist, -apron * 1.03, apron * 1.03, waistFront, waistEdge],
    [lerp(d.waist, d.top, .60), -bib * .91, bib * .91, cz + .057, cz * .93],
    [bibTop, -bib, bib, bibFront, bibEdge]]);
  tube(root, stitch, [[-apron * .83, hem + .027, hemZ + .021],
    [-apron * .44, hem + .023, hemZ + .042], [0, hem + .019, hemZ + .052],
    [apron * .44, hem + .023, hemZ + .042], [apron * .83, hem + .027, hemZ + .021]], .008);
  tube(root, binding, [[-bib, bibTop, bibEdge + .008], [0, bibTop, bibFront + .007],
    [bib, bibTop, bibEdge + .008]], .012);
  const asBelt = [-1, -.54, 0, .54, 1].map(u =>
    [apron * u, waist - .006 * (1 - Math.abs(u)), lerp(waistFront, waistEdge, u ** 2) + .008]);
  tube(root, binding, asBelt, .015);
  box(root, pocket, [0, bibTop - .139, cz + .045], [.228, .169, .063], .020);
  box(root, binding, [0, bibTop - .066, cz + .079], [.208, .015, .012], .004);
  for (let i = 0; i < 2; i++) {
    const s = i * 2 - 1;
    const x = s * bib * .79;
    const buckleZ = lerp(bibFront, bibEdge, .79 ** 2) + .021;
    webbing(ctx, binding, [[x, bibTop - .047, buckleZ],
      [x * 1.31, d.top - .085, fit(x * 1.31, d.top - .085) + .039],
      [x * 1.36, d.top + .021, cz * .43], [x * 1.26, d.top + .034, -.011],
      [x * 1.22, d.top - .024, -cz * .70], [x * .76, d.waist + .075, -cz * .9]], .078);
    box(root, brass, [x, bibTop + .007, buckleZ + .011], [.082, .051, .021], .008);
    box(root, binding, [x, bibTop + .007, buckleZ + .023], [.049, .021, .01], .004);
    const roll = limbFrame(T, root, d.elbows[i], d.wrists[i], .16);
    rings(roll, ochre, [[-.039, .108, .109], [-.018, .117, .115],
      [.041, .124, .123], [.063, .115, .117]], 18);
    rings(roll, stitch, [[-.022, .117, .116], [-.010, .119, .118]], 18);
  }

  const tools = place(T, root, [-d.hipW * .91, d.hip - .05, cz * .70]);
  tools.rotation.set(.09, -.54, -.21);
  box(tools, binding, [0, 0, 0], [.153, .19, .074], .016);
  box(tools, pocket, [0, .057, .041], [.153, .043, .025], .009);
  rings(tools, ochre, [[-.094, .024, .024], [.083, .028, .028],
    [.207, .034, .033], [.234, .027, .027]], 10);
  prism(tools, steel, [[-.023, -.087], [-.063, -.132], [-.055, -.207],
    [-.023, -.260], [.018, -.27], [.051, -.237], [.062, -.152], [.026, -.087]], .026, .013);
  box(tools, stitch, [.052, .139, .006], [.023, .146, .017], .005);

  const [x, y, z] = d.wrists[1];
  const plant = place(T, root, [x + Math.sign(x) * .01, y - .059, z + .166]);
  rings(plant, terracotta, [[-.088, .077, .077], [-.073, .089, .089],
    [.041, .118, .118], [.068, .122, .122]], 16);
  rings(plant, clayLip, [[.051, .122, .122], [.057, .134, .134],
    [.093, .134, .134], [.098, .127, .127]], 16);
  rings(plant, soil, [[.098, .115, .115], [.103, .108, .108]], 16);
  const stem = [[0, .099, 0], [-.015, .167, -.002], [.009, .228, .012], [.016, .292, .02]];
  tube(plant, leaves[0], stem, .009);
  const sprouts = [
    [[-.012, .165, 0], [-.073, .197, .01], [-.124, .226, .026]],
    [[.001, .209, .006], [.055, .233, -.005], [.105, .271, -.023]],
    [[.012, .269, .017], [-.015, .310, .036], [-.028, .35, .06]],
  ];
  for (const [i, sprout] of sprouts.entries()) {
    tube(plant, leaves[0], sprout.slice(0, 2), .006);
    const leaf = limbFrame(T, plant, sprout[1], sprout[2], .56);
    sphere(leaf, leaves[i % 2], [0, 0, 0], [.031, .048, .014], 12);
  }
}

function dressKai(ctx) {
  const { T, root, head, d, kit } = ctx;
  const { mat, box, sphere, tube, rings, prism } = kit;
  const cream = mat(0xf6e7c9, { roughness: .82 });
  const shadow = mat(0xd8c6a9, { roughness: .88 });
  const tomato = mat(0xce4936, { roughness: .79, side: T.DoubleSide });
  const rust = mat(0x9d392e, { roughness: .88 });
  const coal = mat(0x283641, { roughness: .79, side: T.DoubleSide });
  const silver = mat(0x98a6a5, { roughness: .51, metalness: .31 });
  const gold = mat(0xefb95c, { roughness: .57 });
  const kraft = mat(0xc9925a, { roughness: 1 });
  const cz = d.chestD;
  const waist = d.waist + .042;
  const neck = d.top - .04;
  const radius = Math.max(d.hipW * .91, d.shoulder * .72);
  const fit = fitTorso(d);

  rings(root, tomato, [[waist - .055, radius, cz * .91], [waist - .014, radius * 1.03, cz * .94],
    [waist + .048, radius * 1.02, cz * .94], [waist + .059, radius, cz * .91]], 12);
  prism(root, cream, [[-radius * .78, waist + .058], [radius * .78, waist + .058],
    [radius * .62, waist + .133], [-radius * .62, waist + .133]], .047, cz * .90);
  box(root, rust, [0, waist - .005, cz * .95], [.162, .104, .05], .009);
  box(root, silver, [0, waist - .005, cz * .95 + .029], [.111, .066, .018], .008);
  box(root, coal, [0, waist - .005, cz * .95 + .042], [.069, .039, .011], .005);
  const fastener = [waist + .079, d.waist + .23, lerp(d.waist, d.top, .60), neck - .12, neck - .027];
  tube(root, shadow, fastener.map(y => [0, y, fit(0, y) + .013]), .014);
  for (let i = 0; i < 2; i++) {
    const s = i * 2 - 1;
    const x = s * d.shoulder * .45;
    fittedPatch(ctx, tomato, fit, [[s * .073, neck + .02], [s * .137, neck + .025],
      [x * 1.16, neck - .083], [s * .039, neck - .126]], .020);
    const epaulet = place(T, root, [s * d.shoulder * .73, d.top - .026, .001]);
    epaulet.rotation.z = -s * .29;
    box(epaulet, tomato, [0, 0, 0], [.149, .058, cz * 1.15], .015);
    box(epaulet, gold, [s * .035, .032, 0], [.023, .012, cz], .004);
    const cuff = limbFrame(T, root, d.elbows[i], d.wrists[i], .80);
    rings(cuff, tomato, [[-.059, .094, .096], [-.038, .103, .106],
      [.053, .109, .108], [.068, .102, .103]], 8);
    rings(cuff, cream, [[-.007, .105, .108], [.013, .107, .109]], 8);
  }
  const badgeX = -d.shoulder * .44;
  const badgeY = neck - .229;
  const badgeZ = fit(badgeX - .022, badgeY) + .037;
  prism(root, gold, [[badgeX - .111, badgeY + .028], [badgeX + .111, badgeY + .028],
    [badgeX + .078, badgeY - .011], [badgeX + .035, badgeY - .011],
    [badgeX, badgeY - .053], [badgeX - .035, badgeY - .011], [badgeX - .078, badgeY - .011]], .027, badgeZ);
  box(root, tomato, [badgeX, badgeY - .004, badgeZ + .016], [.043, .043, .018], .007);

  const parcelX = d.hipW * .74;
  const parcelY = d.hip + .044;
  const parcelZ = cz * .77 + .084;
  webbing(ctx, coal, [[parcelX - .065, parcelY + .087, parcelZ - .035],
    [parcelX - .051, lerp(parcelY, waist, .65), fit(parcelX - .051, lerp(parcelY, waist, .65)) + .02],
    [parcelX - .028, waist - .023, fit(parcelX - .028, waist) + .055]], .048);
  const parcel = place(T, root, [parcelX, parcelY, parcelZ]);
  parcel.rotation.set(-.075, .31, .14);
  box(parcel, rust, [0, 0, -.058], [.312, .287, .116], .029);
  box(parcel, kraft, [0, .021, .017], [.264, .228, .164], .014);
  box(parcel, cream, [.038, .023, .103], [.046, .229, .012], .003);
  box(parcel, cream, [.038, .137, .019], [.046, .014, .171], .003);
  box(parcel, tomato, [-.059, .067, .107], [.056, .047, .012], .004);
  tube(parcel, coal, [[-.085, -.105, .104], [-.085, .116, .105], [-.085, .176, .03],
    [-.085, .148, -.09]], .013);

  rings(head, cream, [[.752, .361, .308, -.031], [.794, .408, .349, -.03],
    [.889, .419, .357, -.039], [.994, .388, .322, -.058],
    [1.055, .268, .257, -.062], [1.073, .082, .086, -.057]], 12);
  rings(head, tomato, [[.78, .407, .353, -.028], [.812, .416, .36, -.033],
    [.846, .423, .365, -.037]], 12);
  const peak = place(T, head, [0, .783, .271]);
  peak.rotation.x = -.10;
  sphere(peak, tomato, [0, 0, 0], [.385, .033, .258], 18);
  box(head, gold, [0, .899, .318], [.108, .059, .016], .01);
  tube(head, coal, [[-.422, .543, -.049], [-.448, .791, -.072], [-.32, 1.016, -.128],
    [0, 1.088, -.157], [.32, 1.016, -.128], [.448, .791, -.072], [.422, .543, -.049]], .024);
  for (const s of [-1, 1]) {
    box(head, coal, [s * .406, .514, -.049], [.116, .222, .191], .033);
    box(head, silver, [s * .477, .514, -.049], [.052, .171, .145], .020);
    box(head, tomato, [s * .507, .514, -.049], [.014, .098, .085], .014);
  }
  tube(head, coal, [[.463, .465, -.005], [.441, .405, .135], [.351, .356, .271],
    [.244, .342, .336]], .018);
  box(head, coal, [.220, .341, .343], [.075, .048, .047], .013);
}

function dressSana(ctx) {
  const { T, root, d, kit } = ctx;
  const { mat, box, sphere, tube, rings, prism } = kit;
  const russet = mat(0xa6523d, { roughness: .99, side: T.DoubleSide });
  const lining = mat(0x78362b, { roughness: 1 });
  const braid = mat(0xdeae6d, { roughness: .92, side: T.DoubleSide });
  const felt = mat(0x5d5746, { roughness: 1 });
  const cuffWool = mat(0xb07752, { roughness: 1 });
  const leather = mat(0x70402c, { roughness: .91 });
  const flap = mat(0x94603e, { roughness: .91 });
  const brass = mat(0xad8b50, { roughness: .55, metalness: .41 });
  const cz = d.chestD;
  const neck = d.top - .018;
  const capeRows = [
    [d.hip - .05, d.shoulder * .97, cz * 1.35, 1.22, .045, .16],
    [d.hip + .159, d.shoulder * 1.04, cz * 1.39, 1.17, .044, .137],
    [d.waist + .268, d.shoulder * 1.12, cz * 1.36, 1.06, .037, .09],
    [d.top - .188, d.shoulder * 1.13, cz * 1.28, .80, .030, .067],
    [d.top - .073, d.shoulder * 1.05, cz * 1.18, .57, .015, .018],
    [d.top + .013, d.shoulder * .79, cz * .95, .42, .010, .006],
    [neck + .054, d.shoulder * .48, cz * .86, .29, .008, 0],
  ];
  const scallops = capeRows.map(([y, rx, rz, opening, wave, tail]) =>
    Array.from({ length: 29 }, (_, i) => {
      const a = lerp(opening, 2 * Math.PI - opening, i / 28);
      const pleat = Math.cos(a * 7) * wave;
      return [Math.sin(a) * (rx + pleat), y + (Math.cos(a) - .22) * tail + pleat * .40,
        Math.cos(a) * (rz + pleat) - .033];
    }));
  surface(ctx, russet, scallops);
  tube(root, braid, scallops[0], .014);
  tube(root, braid, scallops.map(row => row[0]), .015);
  tube(root, braid, scallops.map(row => row[row.length - 1]), .015);
  rings(root, lining, [[neck - .191, .126, .062, -cz - .153],
    [neck - .12, .226, .088, -cz - .128], [neck - .02, .238, .089, -cz - .087],
    [neck + .074, .159, .109, -cz * .55], [neck + .083, .148, .104, -cz * .52]], 18);
  const claspY = d.top - .111;
  const claspZ = cz * .92 + .018;
  tube(root, leather, [[-.174, claspY + .005, claspZ - .025], [-.087, claspY - .007, claspZ + .012],
    [0, claspY - .029, claspZ + .032], [.091, claspY - .008, claspZ + .012],
    [.172, claspY + .005, claspZ - .025]], .016);
  prism(root, brass, [[-.041, claspY - .027], [0, claspY + .024], [.041, claspY - .027],
    [0, claspY - .069]], .029, claspZ + .044);

  for (let i = 0; i < 2; i++) {
    const sleeve = limbFrame(T, root, d.elbows[i], d.wrists[i], .46);
    const l = Math.hypot(...d.elbows[i].map((v, k) => v - d.wrists[i][k]));
    rings(sleeve, russet, [[-l * .47, .103, .108], [-l * .36, .124, .124],
      [-l * .19, .163, .145], [l * .09, .165, .150], [l * .31, .149, .136],
      [l * .49, .127, .122]], 16);
    rings(sleeve, cuffWool, [[-l * .50, .103, .106], [-l * .45, .109, .112],
      [-l * .33, .129, .128]], 14);
    rings(sleeve, braid, [[-l * .40, .120, .122], [-l * .381, .122, .123]], 14);
  }
  const hem = d.hip * (1 - SANA_SKIRT);
  const breakY = lerp(hem, d.hip, .34);
  const flare = d.hipW * (1 + SANA_SKIRT * .62);
  const skirtDepth = cz * (1 + SANA_SKIRT * .42);
  const border = (offset, lift) => {
    const t = Math.max(0, offset) / (breakY - hem);
    return [hem + offset, lerp(flare, d.hipW * 1.16, t) + lift,
      lerp(skirtDepth, cz * 1.1, t) + lift];
  };
  rings(root, felt, [border(-.016, .003), border(-.002, .016),
    border(.112, .012), border(.156, .004)], 28);
  rings(root, cuffWool, [border(.017, .019), border(.073, .018)], 28);
  rings(root, braid, [border(.083, .018), border(.097, .017)], 28);

  const bagX = d.hipW * .85;
  const bagY = d.hip - .116;
  const bagZ = cz * .84 + .073;
  webbing(ctx, braid, [[bagX, bagY + .109, bagZ], [bagX * .77, d.waist + .031, cz],
    [0, d.waist + .236, cz + .05], [-d.shoulder * .40, d.top - .201, cz + .007],
    [-d.shoulder * .62, d.top - .042, cz * .74], [-d.shoulder * .67, d.top + .035, .024],
    [-d.shoulder * .57, d.top - .041, -cz * 1.08], [-d.shoulder * .04, d.waist + .166, -cz * 1.43],
    [bagX * .78, d.hip - .011, -cz * .95], [bagX * 1.2, bagY + .102, .019]], .063);
  const bag = place(T, root, [bagX, bagY, bagZ]);
  bag.rotation.set(.059, .51, .16);
  box(bag, leather, [0, 0, 0], [.301, .32, .16], .047);
  prism(bag, flap, [[-.151, .128], [.151, .128], [.143, .023], [.084, -.026],
    [0, -.054], [-.084, -.026], [-.143, .023]], .045, .080);
  tube(bag, braid, [[-.14, .121, .106], [-.133, .034, .108], [-.067, -.014, .109],
    [0, -.039, .109], [.067, -.014, .109], [.133, .034, .108], [.14, .121, .106]], .007);
  box(bag, leather, [0, -.065, .107], [.061, .112, .026], .008);
  sphere(bag, brass, [0, -.057, .124], [.028, .031, .012], 12);
}

const NOA_SKIRT = .46;
const SANA_SKIRT = .66;

export const grounded = {
  ren: {
    name: 'レン', latin: 'Ren', style: '山岳・機能服', group: 'real',
    description: '青灰色と青緑の防風シェルに、背負い袋の幅広いストラップ。胸元のクリーム色のカメラと、足首を覆う登山靴が山岳写真家の装いを形づくる。',
    accent: '#559e9d', heads: 7.6,
    body: { shoulder: 1.08, hip: .98, depth: 1.05, thigh: 1.02, arm: 1.05, stance: 1.06, asym: .44, sleeve: 1, shoe: 1.30, shoeWidth: 1.09, shoeLength: 1.08 },
    palette: { skin: 0xbd8d6d, hair: 0x2d2726, iris: 0x474036, top: 0x425763, bottom: 0x39464b, shoe: 0x262d31, trim: 0x397e7e },
    dress: dressRen,
  },
  noa: {
    name: 'ノア', latin: 'Noa', style: '端正な仕立て', group: 'real',
    description: 'ハイカラーの生成りシャツに、深い赤茶のジャケットとひざ丈のスカート。片手には金の箔押しをあしらった深緑のノート。',
    accent: '#ae676d', heads: 7.4,
    body: { shoulder: .92, hip: .98, depth: .92, thigh: .91, arm: .92, stance: .84, asym: -.46, sleeve: 1, shoe: .93, skirt: NOA_SKIRT },
    palette: { skin: 0xcf9b83, hair: 0x2b2121, iris: 0x5d5140, top: 0x552a35, bottom: 0x48252c, shoe: 0x2c2527, trim: 0xf0e1cb },
    dress: dressNoa,
  },
  isaac: {
    name: 'アイザック', latin: 'Isaac', style: '庭仕事の普段着', group: 'real',
    description: '黄土色の袖をたくし上げ、セージ色の前掛けを太い肩紐で留めた庭師。腰に移植ごてを差し、素焼き鉢の苗を手にしている。',
    accent: '#9ba57a', heads: 7,
    body: { shoulder: 1.04, hip: 1.07, depth: 1.13, thigh: 1.05, arm: 1.06, stance: 1.19, asym: .27, sleeve: .52, shoe: 1.09 },
    palette: { skin: 0xae8065, hair: 0xb5aaa0, iris: 0x625b4b, top: 0xa87036, bottom: 0x64715b, shoe: 0x3d3c32, trim: 0xb4ac84 },
    dress: dressIsaac,
  },
  kai: {
    name: 'カイ', latin: 'Kai', style: 'レトロ航空便', group: 'graphic',
    description: 'クリーム色の短い上着にトマト色の切り替え。つばのある飛行帽とマイク付きヘッドセットをつけ、羽根の胸章の下に小包を提げる。',
    accent: '#ea6f51', heads: 6.5,
    body: { shoulder: 1.17, hip: .94, depth: 1.02, thigh: .98, arm: 1.03, stance: 1.16, asym: -.31, sleeve: 1, shoe: 1.04 },
    palette: { skin: 0xd99b6e, hair: 0x473026, iris: 0x52372c, top: 0xf2e1c1, bottom: 0xae3e32, shoe: 0x313a3e, trim: 0xcc4736 },
    dress: dressKai,
  },
  sana: {
    name: 'サナ', latin: 'Sana', style: '絵本の旅支度', group: 'graphic',
    description: '赤錆色の外套を金茶の縁取りで囲み、ふくらんだ袖と厚手のウールスカートを重ねた旅人。斜め掛けの革鞄が歩くための装いを引き締める。',
    accent: '#cd8b63', heads: 6,
    body: { shoulder: .94, hip: 1.09, depth: 1.06, thigh: 1.04, arm: 1.06, stance: .94, asym: .35, sleeve: 1, shoe: 1.09, skirt: SANA_SKIRT },
    palette: { skin: 0xad7457, hair: 0x422923, iris: 0x553829, top: 0x97553e, bottom: 0x5d5746, shoe: 0x49342e, trim: 0xd4aa70 },
    dress: dressSana,
  },
};
