const PI = Math.PI;
const cos = Math.cos;
const sin = Math.sin;
const mix = (a, b, t) => a + (b - a) * t;
const between = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const offset = (p, x, y, z) => [p[0] + x, p[1] + y, p[2] + z];
const lobe = (x, count) => (1 + cos(x * PI * count)) * .5;

function surface(T, parent, material, positions, indices) {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new T.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

function patch(T, parent, material, u, v, point, flip = false) {
  const positions = [], indices = [];
  for (let j = 0; j <= v; j++) for (let i = 0; i <= u; i++) {
    positions.push(...point(i / u, j / v));
    if (i === u || j === v) continue;
    const a = j * (u + 1) + i, b = a + u + 1;
    if (flip) indices.push(a, b, a + 1, a + 1, b, b + 1);
    else indices.push(a, a + 1, b, a + 1, b + 1, b);
  }
  surface(T, parent, material, positions, indices);
}

function loft(T, parent, material, rows, segments = 16) {
  const positions = [], indices = [];
  const axis = new T.Vector3(0, 0, 1), tangent = new T.Vector3();
  const across = new T.Vector3(), depth = new T.Vector3(), previous = new T.Vector3();
  for (let j = 0; j < rows.length; j++) {
    const [[x, y, z], rx, rz] = rows[j];
    tangent.fromArray(rows[Math.min(j + 1, rows.length - 1)][0])
      .sub(previous.fromArray(rows[Math.max(j - 1, 0)][0])).normalize();
    across.crossVectors(tangent, axis).normalize();
    depth.crossVectors(across, tangent);
    for (let i = 0; i < segments; i++) {
      const a = i / segments * 2 * PI, u = cos(a) * rx, v = sin(a) * rz;
      positions.push(x + across.x * u + depth.x * v, y + across.y * u + depth.y * v, z + depth.z * v);
      if (!j) continue;
      const b = j * segments + i, c = j * segments + (i + 1) % segments;
      indices.push(b - segments, b, c - segments, c - segments, b, c);
    }
  }
  const start = positions.length / 3, end = start + 1, last = (rows.length - 1) * segments;
  positions.push(...rows[0][0], ...rows.at(-1)[0]);
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    indices.push(start, i, j, end, last + j, last + i);
  }
  surface(T, parent, material, positions, indices);
}

function limb(ctx, material, start, end, rows, segments) {
  const { T, root, d } = ctx;
  loft(T, root, material, rows.map(([t, rx, rz = rx]) => [between(start, end, t), rx * d.h, rz * d.h]), segments);
}

function atY(rows, y) {
  let i = 1;
  while (i < rows.length - 1 && rows[i][0] < y) i++;
  const a = rows[i - 1], b = rows[i];
  const t = Math.max(0, Math.min(1, (y - a[0]) / (b[0] - a[0])));
  return [mix(a[1], b[1], t), mix(a[2], b[2], t), mix(a[3] ?? 0, b[3] ?? 0, t), mix(a[4] ?? 0, b[4] ?? 0, t)];
}

function front(rows, x, y, gap, back = false) {
  const [rx, rz, z, cx] = atY(rows, y);
  const depth = rz * Math.sqrt(Math.max(.015, 1 - ((x - cx) / rx) ** 2));
  return [x, y, z + (back ? -1 : 1) * (depth + gap)];
}

function path(count, point) {
  return Array.from({ length: count + 1 }, (_, i) => point(i / count));
}

function flatShape(kit, parent, material, coords, [x, y, z], r, thickness, aspect = 1, tilt = 0) {
  const c = cos(tilt), s = sin(tilt);
  return kit.prism(parent, material, coords.map(([u, v]) => [x + r * (u * c - v * aspect * s), y + r * (u * s + v * aspect * c)]), thickness, z);
}

const spark = [[0, 1], [-.21, .23], [-.72, 0], [-.21, -.23], [0, -1], [.21, -.23], [.72, 0], [.21, .23]];
const star = Array.from({ length: 10 }, (_, i) => {
  const a = PI / 2 + i * PI / 5, r = i % 2 ? .43 : 1;
  return [cos(a) * r, sin(a) * r];
});
const crescent = [
  ...path(18, t => { const a = mix(.29, 1.71, t) * PI; return [cos(a), sin(a)]; }),
  ...path(15, t => [.613 - .91 * sin(PI * t), mix(-.79, .79, t)]).slice(1, -1),
];
const zig = [[.19, 1], [-.57, -.06], [-.01, -.06], [-.27, -1], [.65, .25], [.09, .25]];

function bow(kit, parent, material, clasp, center, size) {
  const [x, y, z] = center;
  for (const s of [-1, 1]) {
    kit.prism(parent, material, [[x, y], [x + s * size * .89, y + size * .46],
      [x + s * size, y + size * .17], [x + s * size * .91, y - size * .39]], size * .17, z);
    kit.prism(parent, material, [[x + s * size * .09, y], [x + s * size * .43, y - size * .73],
      [x + s * size * .67, y - size * .68], [x + s * size * .64, y - size * .89],
      [x + s * size * .38, y - size * .97], [x + s * size * .14, y - size * .65]], size * .075, z);
  }
  kit.sphere(parent, clasp, center, [size * .23, size * .25, size * .17], 14);
}

function shoulder(d, i, outward, up) {
  const sign = i ? 1 : -1;
  return [d.elbows[i][0] + sign * (outward * d.h - d.shoulder * .26), d.top - .08 + up * d.h, -.035];
}

function dressJo(ctx) {
  const { T, root, head, d, kit } = ctx, u = d.h, s = d.shoulder, D = d.chestD;
  const shell = kit.mat(0x393a8f), cuff = kit.mat(0x202049), line = kit.mat(0xcae860);
  const contrast = kit.mat(0x7776ba), graphite = kit.mat(0x242438), sole = kit.mat(0xd2d7d1);
  const hardware = kit.mat(0xe8e8e4, { metalness: .48, roughness: .36 });
  const hem = mix(d.hip, d.waist, .16), top = d.top;
  const jacket = [[hem - .035 * u, s * .81, D * 1.02], [hem + .06 * u, s * .88, D * 1.14],
    [mix(hem, top, .39), s * 1.03, D * 1.20, .012 * u], [mix(hem, top, .78), s * 1.08, D * 1.23, -.018 * u],
    [top + .005 * u, s * .99, D * .98], [top + .09 * u, s * .62, D * .78]];
  kit.rings(root, shell, jacket, 40);
  kit.rings(root, cuff, jacket.slice(0, 2).map(([y, x, z]) => [y, x + .013 * u, z + .012 * u]), 40);
  kit.tube(root, line, path(38, t => { const a = t * 2 * PI; return [s * .868 * cos(a), hem + .04 * u, D * 1.14 * sin(a)]; }), .012 * u);
  kit.rings(root, cuff, [[top + .034 * u, .255 * u, .192 * u], [top + .13 * u, .229 * u, .178 * u]], 30);
  for (let i = 0; i < 2; i++) {
    const sign = i ? 1 : -1, a = shoulder(d, i, -.067, .09), b = d.elbows[i], c = d.wrists[i];
    loft(T, root, shell, [[a, .185 * u, .193 * u], [between(a, b, .27), .248 * u, .233 * u],
      [between(a, b, .75), .212 * u, .211 * u], [b, .188 * u, .188 * u],
      [between(b, c, .57), .155 * u, .168 * u], [between(b, c, .91), .124 * u, .131 * u], [c, .113 * u, .119 * u]]);
    limb(ctx, cuff, b, c, [[.82, .137], [.93, .132], [1.01, .12, .124]]);
    limb(ctx, line, b, c, [[.88, .139], [.905, .138]]);
    const sleeveLine = (start, end, z0, z1) => path(5, t => offset(between(start, end, t), sign * .094 * u, 0, mix(z0, z1, t) * u));
    kit.tube(root, line, [...sleeveLine(between(a, b, .23), b, .217, .171), ...sleeveLine(b, between(b, c, .76), .17, .103).slice(1)], .017 * u);
    const pocket = path(6, t => front(jacket, sign * mix(.31, .67, t) * s, hem + mix(.20, .35, t) * (top - hem), .018 * u));
    kit.tube(root, cuff, pocket, .037 * u);
    kit.tube(root, contrast, pocket.map(p => offset(p, 0, .01 * u, .023 * u)), .009 * u);
    const ankle = d.ankles[i], foot = [ankle[0], .072 * u, ankle[2] + .105 * u];
    kit.sphere(root, graphite, offset(foot, 0, -.023 * u, 0), [.233 * u, .057 * u, .333 * u], 24);
    kit.sphere(root, sole, offset(foot, 0, .006 * u, 0), [.240 * u, .067 * u, .342 * u], 24);
    kit.sphere(root, shell, offset(foot, 0, .090 * u, .016 * u), [.219 * u, .129 * u, .322 * u], 24);
    kit.sphere(root, contrast, offset(foot, 0, .123 * u, .204 * u), [.184 * u, .071 * u, .13 * u], 20);
    const tongueY = Math.max(.262 * u, ankle[1]);
    kit.sphere(root, cuff, [foot[0], tongueY, foot[2] + .059 * u], [.134 * u, .082 * u, .161 * u], 22);
    for (let j = 0; j < 3; j++) {
      const z = foot[2] + (.004 + j * .058) * u;
      kit.tube(root, j === 1 ? sole : line, [[foot[0] - .111 * u, tongueY + .047 * u, z],
        [foot[0], tongueY + (.081 - .005 * j) * u, z + .018 * u],
        [foot[0] + .111 * u, tongueY + .047 * u, z]], .014 * u);
    }
    kit.box(root, line, offset(foot, 0, .098 * u, -.29 * u), [.132 * u, .10 * u, .026 * u], .014 * u);
  }
  const zipper = (t, dx = 0) => front(jacket, (.09 - .13 * t + dx) * u, mix(hem + .061 * u, top + .015 * u, t), .022 * u);
  kit.tube(root, cuff, path(13, t => zipper(t)), .029 * u);
  kit.tube(root, hardware, path(13, t => zipper(t, .009)), .009 * u);
  for (let i = 1; i < 15; i++) kit.box(root, hardware, offset(zipper(i / 16), 0, 0, .01 * u), [.029 * u, .006 * u, .01 * u]);
  kit.box(root, line, offset(zipper(.72), .004 * u, -.018 * u, .024 * u), [.048 * u, .08 * u, .022 * u], .01 * u);
  const shoulderMark = front(jacket, -.43 * s, mix(hem, top, .75), .023 * u);
  flatShape(kit, root, line, zig, shoulderMark, .10 * u, .014 * u, .68, -.32);
  const back = front(jacket, 0, mix(hem, top, .58), .024 * u, true);
  flatShape(kit, root, contrast, zig, back, .26 * u, .019 * u, .86, .18);
  kit.tube(head, graphite, path(20, t => { const a = t * PI; return [.53 * cos(a), .50 + .65 * sin(a), -.083]; }), .055);
  kit.tube(head, line, path(20, t => { const a = t * PI; return [.54 * cos(a), .51 + .655 * sin(a), -.069]; }), .017);
  for (const sign of [-1, 1]) {
    kit.sphere(head, cuff, [sign * .475, .54, -.043], [.106, .205, .159], 24);
    kit.sphere(head, graphite, [sign * .545, .54, -.043], [.102, .178, .139], 24);
    kit.sphere(head, line, [sign * .624, .54, -.043], [.033, .136, .102], 22);
    kit.sphere(head, contrast, [sign * .652, .54, -.041], [.016, .074, .062], 20);
  }
}

function dressYui(ctx) {
  const { T, root, d, kit } = ctx, u = d.h, s = d.shoulder, D = d.chestD;
  const blue = kit.mat(0x304fac), shadow = kit.mat(0x213272), ocean = kit.mat(0x5575cf);
  const ivory = kit.mat(0xe9edf5), navy = kit.mat(0x222b4a), leather = kit.mat(0x5d3c46);
  const edge = kit.mat(0x9d6671), brass = kit.mat(0xe8bc6e, { metalness: .5, roughness: .38 });
  const top = d.top, hem = d.hip + .034 * u;
  const jacket = [[hem, d.hipW * 1.055, D * .95], [mix(hem, top, .39), s * .755, D * .88],
    [mix(hem, top, .76), s * .925, D * 1.08, .008 * u], [top, s * .845, D * .86],
    [top + .037 * u, s * .53, D * .66]];
  kit.rings(root, blue, jacket, 36);
  kit.rings(root, shadow, [[top + .023 * u, .253 * u, .194 * u], [top + .16 * u, .219 * u, .171 * u]], 26);
  kit.tube(root, brass, path(14, t => [.222 * u * cos(t * PI), top + .149 * u, .174 * u * sin(t * PI)]), .012 * u);
  const flap = (f, t) => {
    const rad = mix(-.71, .82, f), y = mix(hem - (.16 - .26 * f) * u, top - .075 * u, t);
    const x = s * mix(rad, rad * .48 + .22, t);
    return front(jacket, x, y, (.027 + .019 * sin(f * PI)) * u);
  };
  patch(T, root, ocean, 12, 12, flap);
  kit.tube(root, ivory, path(14, t => flap(0, t)), .015 * u);
  kit.tube(root, shadow, path(14, t => flap(1, t)), .016 * u);
  kit.tube(root, brass, path(12, t => flap(t, 0)), .012 * u);
  kit.rings(root, ivory, [[d.hip - .156 * u, d.hipW * 1.013, D * .98],
    [d.hip - .025 * u, d.hipW * 1.067, D * 1.065], [hem + .029 * u, d.hipW * 1.044, D * .983]], 34);
  const thighScale = d.hipW / u;
  const shortSizes = rows => rows.map(([t, x, z]) => [t, x * thighScale, z * thighScale]);
  for (let i = 0; i < 2; i++) {
    const a = shoulder(d, i, -.033, .036), b = d.elbows[i], c = d.wrists[i];
    loft(T, root, i ? shadow : blue, [[a, .172 * u, .164 * u], [between(a, b, .30), .18 * u, .177 * u],
      [between(a, b, .73), .146 * u, .144 * u], [b, .131 * u, .134 * u],
      [between(b, c, .51), .118 * u, .123 * u], [c, .091 * u, .101 * u]]);
    if (i) {
      limb(ctx, ivory, a, b, [[.08, .186, .171], [.25, .193, .187], [.70, .16, .152], [.87, .149, .151]]);
      limb(ctx, brass, a, b, [[.83, .153, .155], [.86, .153, .155]]);
    }
    limb(ctx, ivory, b, c, [[.83, .108, .11], [.98, .105, .107]]);
    const knee = d.knees[i], ankle = d.ankles[i], thigh = [.84 * knee[0], d.hip + .08, 0];
    limb(ctx, ivory, thigh, knee, shortSizes([[0, .54, .55], [.15, .555, .55], [.40, .486, .488], [.59, .421, .436]]));
    limb(ctx, navy, thigh, knee, shortSizes([[.56, .438, .447], [.59, .432, .448], [.62, .419, .435]]));
    const ax = ankle[0], az = ankle[2];
    kit.sphere(root, navy, [ax, .053 * u, az + .095 * u], [.154 * u, .05 * u, .27 * u], 20);
    kit.sphere(root, ivory, [ax, .108 * u, az + .102 * u], [.149 * u, .09 * u, .26 * u], 24);
    kit.sphere(root, blue, [ax, ankle[1] + .012 * u, az + .028 * u], [.134 * u, .17 * u, .149 * u], 20);
    kit.tube(root, brass, [[ax - .078 * u, .174 * u, az + .229 * u], [ax, .186 * u, az + .244 * u], [ax + .078 * u, .174 * u, az + .229 * u]], .013 * u);
  }
  // Short overskirt is a separate asymmetric flap, with the dark stretch leggings visible below it.
  const shortsFlap = (t, f) => {
    const a = mix(PI * .51, -.30, t), pleat = .026 * u * f * cos(PI * 8 * t);
    const r = mix(d.hipW * 1.06, d.hipW * 1.20, f) + pleat;
    return [cos(a) * r, hem - f * (.31 + .08 * t) * u, sin(a) * (mix(D, D * 1.15, f) + pleat)];
  };
  patch(T, root, ivory, 28, 9, shortsFlap, true);
  kit.tube(root, brass, path(26, t => shortsFlap(t, 1)), .012 * u);
  const strap = path(14, t => {
    const x = mix(-s * .77, d.hipW * 1.04, t), y = mix(top - .013 * u, hem + .037 * u, t);
    return front(jacket, x, y, .077 * u);
  });
  kit.tube(root, leather, strap, .035 * u);
  kit.tube(root, brass, strap.map(p => offset(p, -.012 * u, 0, .027 * u)), .007 * u);
  const backStrap = path(13, t => front(jacket, mix(-s * .79, d.hipW * 1.05, t), mix(top, hem + .026 * u, t), .036 * u, true));
  kit.tube(root, leather, [strap[0], [-s * .8, top + .011 * u, 0], ...backStrap], .036 * u);
  const bag = [d.hipW + .193 * u, hem - .184 * u, D * .79];
  kit.box(root, leather, bag, [.464 * u, .488 * u, .282 * u], .06 * u);
  kit.box(root, edge, offset(bag, 0, .128 * u, .103 * u), [.476 * u, .214 * u, .127 * u], .035 * u);
  kit.tube(root, leather, [strap.at(-1), offset(bag, -.14 * u, .21 * u, 0), offset(bag, -.15 * u, .15 * u, .035 * u)], .027 * u);
  kit.box(root, brass, offset(bag, 0, .045 * u, .176 * u), [.11 * u, .091 * u, .032 * u], .015 * u);
  kit.box(root, leather, offset(bag, 0, .045 * u, .195 * u), [.057 * u, .046 * u, .014 * u], .008 * u);
  for (const x of [-.15, .15]) {
    kit.box(root, edge, offset(bag, x * u, -.102 * u, .144 * u), [.1 * u, .17 * u, .054 * u], .017 * u);
    kit.tube(root, brass, [offset(bag, x * u, -.06 * u, .158 * u), offset(bag, x * u, .017 * u, .158 * u)], .012 * u);
  }
  const chart = [[.16, .55], [.37, .63], [.51, .79], [.71, .75], [.61, .52]].map(([x, y]) => front(jacket, x * s, mix(hem, top, y), .067 * u));
  for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 4], [4, 1]]) kit.tube(root, brass, [chart[a], chart[b]], .007 * u);
  chart.forEach((p, i) => flatShape(kit, root, brass, spark, p, (i === 2 ? .092 : .048) * u, .011 * u));
}

function bell(ctx, fabric, hemTrim, rows, pleats, amount) {
  const { T, root, kit, d } = ctx;
  const n = pleats * 8, positions = [], indices = [];
  const sample = (row, t, a) => {
    const [y, rx, rz] = row, f = t ** .78, p = amount * f * (.7 * cos(a * pleats) + .3 * cos(2 * a * pleats + .7));
    return [(rx + p) * cos(a), y + .022 * d.h * f * sin(a * 3 + .3), (rz + p * .83) * sin(a)];
  };
  for (let j = 0; j < rows.length; j++) {
    const f = 1 - j / (rows.length - 1);
    for (let i = 0; i < n; i++) {
      positions.push(...sample(rows[j], f, i * 2 * PI / n));
      if (!j) continue;
      const a = j * n + i, b = j * n + (i + 1) % n;
      indices.push(a - n, a, b - n, b - n, a, b);
    }
  }
  surface(T, root, fabric, positions, indices);
  kit.tube(root, hemTrim, path(pleats * 4, t => sample(rows[0], 1, t * PI * 2)), .022 * d.h);
}

function apron(ctx, material, binding, rows, shape) {
  const { T, root, kit, d } = ctx;
  const point = (t, f) => {
    const [y0, y1, a0, a1, petalCount, scallop, stand] = shape;
    const x = 2 * t - 1, a = PI / 2 - x * mix(a0, a1, f);
    const y = mix(y0, y1 + scallop * (1 - lobe(x, petalCount)), f);
    const [rx, rz] = atY(rows, y);
    const lift = stand * (1 + .12 * cos(t * 6 * PI) * f);
    return [(rx + lift * .42) * cos(a), y, (rz + lift) * sin(a)];
  };
  patch(T, root, material, 40, 12, point, true);
  kit.tube(root, binding, path(40, t => point(t, 1)), .013 * d.h);
  kit.tube(root, binding, path(12, t => point(0, t)), .01 * d.h);
  kit.tube(root, binding, path(12, t => point(1, t)), .01 * d.h);
  return point;
}

function maryJanes(ctx, body, strap, buckle) {
  const { kit, root, d } = ctx, u = d.h;
  for (const [x, , z] of d.ankles) {
    kit.sphere(root, strap, [x, .048 * u, z + .083 * u], [.133 * u, .049 * u, .241 * u], 22);
    kit.sphere(root, body, [x, .099 * u, z + .112 * u], [.132 * u, .091 * u, .248 * u], 24);
    kit.sphere(root, body, [x, .126 * u, z + .224 * u], [.124 * u, .07 * u, .133 * u], 24);
    const sign = x > 0 ? 1 : -1;
    kit.tube(root, strap, [[x - .118 * u, .116 * u, z + .071 * u], [x - .069 * u, .197 * u, z + .091 * u],
      [x + .061 * u, .198 * u, z + .111 * u], [x + .116 * u, .123 * u, z + .116 * u]], .022 * u);
    kit.box(root, buckle, [x + sign * .084 * u, .197 * u, z + (.102 + sign * .012) * u], [.056 * u, .029 * u, .047 * u], .007 * u);
  }
}

function dressMio(ctx) {
  const { T, root, d, kit } = ctx, u = d.h, s = d.shoulder, D = d.chestD;
  const pink = kit.mat(0xe4a0a7), rose = kit.mat(0xb84364, { side: T.DoubleSide }), berry = kit.mat(0x863856);
  const clotted = kit.mat(0xffecd4, { side: T.DoubleSide }), ivory = kit.mat(0xfff7df);
  const tea = kit.mat(0x573344), gilt = kit.mat(0xe7bc77, { metalness: .37 });
  const bodice = [[d.hip, d.hipW * 1.035, D * .95], [d.waist, s * .77, D * .91],
    [mix(d.waist, d.top, .61), s * .929, D * 1.11], [d.top, s * .79, D * .91],
    [d.top + .051 * u, s * .57, D * .72]];
  kit.rings(root, pink, bodice, 34);
  const y0 = d.waist + .055 * u, end = d.hip * .43;
  const skirt = [[end, d.hipW * 1.70, D * 1.81], [end + .105 * u, d.hipW * 1.695, D * 1.77],
    [mix(end, y0, .27), d.hipW * 1.56, D * 1.63], [mix(end, y0, .56), d.hipW * 1.40, D * 1.43],
    [mix(end, y0, .79), d.hipW * 1.20, D * 1.17], [y0, s * .78, D * .955]];
  bell(ctx, rose, berry, skirt, 13, .077 * u);
  const underskirt = skirt.slice(0, 3).map(([y, x, z]) => [y - .046 * u, x * .955, z * .951]);
  kit.rings(root, clotted, underskirt, 42);
  kit.tube(root, ivory, path(46, t => {
    const a = 2 * PI * t, [y, x, z] = underskirt[0];
    return [x * cos(a), y - .014 * u * (1 + cos(23 * a)), z * sin(a)];
  }), .016 * u);
  const panel = apron(ctx, clotted, pink, skirt, [y0, end + .20 * u, 1.16, 1.09, 6, .099 * u, .106 * u]);
  const bib = (t, f) => {
    const x = (2 * t - 1) * mix(.245, .345, f) * s;
    return front(bodice, x, mix(y0 - .016 * u, d.top - (.227 + .062 * (1 - lobe(2 * t - 1, 2))) * u, f), .047 * u);
  };
  patch(T, root, clotted, 20, 9, bib);
  kit.tube(root, pink, path(18, t => bib(t, 1)), .017 * u);
  for (const side of [-1, 1]) {
    const i = side > 0 ? 1 : 0, a = shoulder(d, i, -.045, .065), b = d.elbows[i];
    const rows = [[-.09, .086, .137], [.12, .187, .203], [.32, .233, .242], [.52, .238, .223], [.72, .201, .195], [.81, .143, .153]];
    limb(ctx, clotted, a, b, rows, 24);
    limb(ctx, pink, a, b, [[.79, .15, .168], [.85, .151, .167], [.91, .133, .147]]);
    for (const s1 of [-1, 1]) {
      kit.tube(root, pink, rows.slice(1).map(([t, r, z]) => offset(between(a, b, t), s1 * r * .55 * u, 0, z * .83 * u)), .01 * u);
    }
    const collar = path(10, t => front(bodice, side * mix(.034, .38, sin(t * PI / 2)) * u,
      d.top - (.066 + .126 * sin(t * PI)) * u, .023 * u));
    kit.tube(root, ivory, collar, .043 * u);
  }
  const waist = atY(skirt, y0 - .034 * u);
  kit.rings(root, berry, [[y0 - .061 * u, waist[0] + .035 * u, waist[1] + .036 * u],
    [y0 + .018 * u, waist[0] + .023 * u, waist[1] + .031 * u]], 36);
  bow(kit, root, rose, pink, [0, y0 - .007 * u, -waist[1] - .078 * u], .337 * u);
  bow(kit, root, pink, gilt, [0, y0 - .03 * u, waist[1] + .113 * u], .174 * u);
  for (const t of [.34, .5, .66]) {
    const pocket = offset(panel(t, .78), 0, 0, .014 * u);
    const blossom = path(10, a => { const th = 2 * PI * a, r = a * 10 % 2 < .5 ? 1 : .68; return [r * cos(th), r * sin(th)]; }).slice(0, -1);
    flatShape(kit, root, pink, blossom, pocket, .05 * u, .012 * u);
    kit.sphere(root, gilt, offset(pocket, 0, 0, .009 * u), [.013 * u, .013 * u, .007 * u], 10);
  }
  maryJanes(ctx, tea, berry, gilt);
}

function dressRuru(ctx) {
  const { T, root, head, d, kit } = ctx, u = d.h, D = d.chestD, s = d.shoulder;
  const mint = kit.mat(0x8bd0bd), darkMint = kit.mat(0x569f91), rose = kit.mat(0xe6a1af);
  const pink = kit.mat(0xf3bbc3), cream = kit.mat(0xffeed8, { side: T.DoubleSide }), rust = kit.mat(0xb9687e);
  const hood = (t, f) => {
    const a = 2 * PI * t, roll = sin(PI * f), c = cos(f * PI / 2);
    return [cos(a) * (.579 * c + .184 * roll), .585 + sin(a) * (.625 * c + .12 * roll), .305 - .923 * f + .042 * sin(a) * c];
  };
  patch(T, head, mint, 48, 18, hood, true);
  kit.tube(head, rose, path(48, t => hood(t, 0)), .062);
  kit.tube(head, cream, path(48, t => offset(hood(t, 0), 0, 0, .051)), .013);
  kit.tube(head, darkMint, path(38, t => hood(.25, .09 + .85 * t)), .015);
  for (const sgn of [-1, 1]) {
    const top = sgn > 0 ? 1.93 : 2.17, lean = sgn > 0 ? .73 : .44;
    const ear = [[sgn * .30, 1.087, -.097], [sgn * .36, 1.28, -.081], [sgn * (lean * .80), mix(1.30, top, .48), -.032],
      [sgn * lean, top - .15, .035], [sgn * (lean + .025), top - .05, .079], [sgn * (lean + .025), top, .088]];
    loft(T, head, mint, ear.map((p, i) => [p, [.178, .214, .204, .161, .095, .014][i], [.139, .145, .132, .113, .073, .012][i]]), 24);
    const center = [offset(ear[0], 0, .088, .083), offset(ear[1], 0, .02, .109), offset(ear[2], 0, .026, .112),
      offset(ear[3], 0, .004, .100), offset(ear[4], 0, -.022, .068)];
    loft(T, head, rose, center.map((p, i) => [p, [.057, .127, .129, .091, .009][i], [.024, .045, .044, .033, .014][i]]), 22);
  }
  bow(kit, head, rose, cream, [.40, 1.118, .296], .153);
  const bibY = d.waist + .028 * u, hem = d.hip * .52;
  const rows = [[hem, d.hipW * 1.58, D * 1.52], [hem + .115 * u, d.hipW * 1.55, D * 1.47],
    [mix(hem, bibY, .56), d.hipW * 1.34, D * 1.26], [bibY, s * .82, D * .91]];
  bell(ctx, kit.mat(0x82c5b1, { side: T.DoubleSide }), darkMint, rows, 9, .041 * u);
  const yoke = [[d.hip, d.hipW * 1.09, D * .92], [d.waist, s * .83, D * .91],
    [mix(d.waist, d.top, .58), s * .96, D * 1.10], [d.top, s * .83, D * .85]];
  kit.rings(root, mint, yoke, 34);
  const bib = (t, f) => {
    const p = 2 * t - 1, y = mix(bibY, d.top - (.105 + .10 * Math.abs(p) ** 3) * u, f);
    return front(yoke, p * mix(.43, .53, f) * s, y, .032 * u);
  };
  patch(T, root, cream, 26, 10, bib);
  kit.tube(root, rose, path(22, t => bib(t, 1)), .017 * u);
  const cloth = apron(ctx, cream, rose, rows, [bibY, hem + .092 * u, .88, 1.24, 6, .069 * u, .066 * u]);
  kit.rings(root, rose, [[bibY - .02 * u, s * .85, D * .957], [bibY + .036 * u, s * .839, D * .939]], 34);
  bow(kit, root, rose, pink, [0, bibY + .028 * u, -D * .99], .253 * u);
  const patchPos = offset(cloth(.61, .61), 0, 0, .013 * u);
  kit.sphere(root, pink, patchPos, [.094 * u, .071 * u, .020 * u], 20);
  for (const sign of [-1, 1]) {
    kit.sphere(root, pink, offset(patchPos, sign * .037 * u, .072 * u, 0), [.025 * u, .06 * u, .017 * u], 16);
    kit.sphere(root, rust, offset(patchPos, sign * .033 * u, .011 * u, .019 * u), [.011 * u, .012 * u, .008 * u], 12);
  }
  for (let i = 0; i < 2; i++) {
    const a = shoulder(d, i, -.023, .014), b = d.elbows[i], c = d.wrists[i];
    limb(ctx, mint, a, b, [[-.10, .110], [.13, .166], [.46, .181, .174], [.79, .155], [.98, .124]]);
    limb(ctx, rose, b, c, [[.76, .129], [.89, .131], [1, .118]]);
    const [x, , z] = d.ankles[i];
    kit.sphere(root, darkMint, [x, .052 * u, z + .062 * u], [.192 * u, .049 * u, .238 * u], 22);
    kit.sphere(root, mint, [x, .11 * u, z + .077 * u], [.195 * u, .112 * u, .248 * u], 26);
    kit.sphere(root, pink, [x, .122 * u, z + .261 * u], [.124 * u, .063 * u, .072 * u], 22);
    kit.sphere(root, cream, [x, .207 * u, z + .148 * u], [.078 * u, .035 * u, .062 * u], 18);
  }
}

function dressLumi(ctx) {
  const { T, root, head, d, kit } = ctx, u = d.h, D = d.chestD, s = d.shoulder;
  const ink = kit.mat(0x35275b), grape = kit.mat(0x51417e), wine = kit.mat(0x9c528d);
  const magenta = kit.mat(0xc273ae), violet = kit.mat(0x785ca0), gilt = kit.mat(0xf1c078, { metalness: .42, roughness: .39 });
  const glow = kit.mat(0xffda8d, { emissive: 0xffa83b, emissiveIntensity: .29 });
  const roseLight = kit.mat(0xf2a7ce, { emissive: 0xc358a9, emissiveIntensity: .16 });
  const brim = (t, r, underside = false) => {
    const a = t * 2 * PI, wave = (.095 * cos(a + .44) - .073 * cos(a * 2 - .6)) * r ** 1.7;
    return [.955 * r * cos(a) - .017, 1.077 - .055 * r + wave + (underside ? -.049 : 0), .759 * sin(a) * r - .06];
  };
  patch(T, head, grape, 56, 12, (t, f) => brim(t, f));
  patch(T, head, wine, 56, 12, (t, f) => brim(t, f, true), true);
  kit.tube(head, ink, path(56, t => offset(brim(t, 1), 0, -.024, 0)), .039);
  kit.tube(head, gilt, path(56, t => offset(brim(t, .992), 0, .012, 0)), .014);
  const peak = [[[0, 1.055, -.098], .585, .501], [[.015, 1.202, -.115], .499, .414], [[.035, 1.398, -.127], .377, .315],
    [[-.017, 1.617, -.144], .262, .239], [[-.183, 1.799, -.117], .173, .162], [[-.378, 1.904, -.079], .125, .119],
    [[-.566, 1.898, -.059], .084, .085], [[-.725, 1.795, -.020], .045, .054], [[-.796, 1.747, .012], .009, .011]];
  loft(T, head, ink, peak, 36);
  loft(T, head, wine, [[peak[0][0], .597, .512], [[.014, 1.156, -.11], .535, .455], [[.018, 1.21, -.115], .507, .427]], 36);
  kit.tube(head, magenta, path(40, t => [.507 * cos(t * PI * 2) + .018, 1.208, .427 * sin(t * PI * 2) - .114]), .019);
  const pin = new T.Group();
  pin.position.set(.042, 1.341, .258);
  pin.rotation.x = -.54;
  head.add(pin);
  flatShape(kit, pin, gilt, crescent, [0, 0, 0], .153, .031, 1, -.38);
  flatShape(kit, pin, glow, spark, [.113, .054, -.014], .057, .024, 1, .13);
  kit.tube(head, gilt, [[-.793, 1.753, .017], [-.835, 1.659, .038], [-.823, 1.579, .051]], .014);
  flatShape(kit, head, gilt, star, [-.823, 1.542, .052], .101, .035, 1, -.18);
  const cape = (t, f) => {
    const a = mix(.48, -PI - .48, t), fold = .05 * cos(t * 11 * PI) * f;
    const rx = mix(s * .86, s * 1.80, f) + fold * u;
    const rz = mix(D * .93, D * 1.59, f) + fold * u;
    const hem = Math.max(.28 * u, d.hip - .39 * u) + .112 * u * lobe(2 * t - 1, 8);
    return [rx * cos(a), mix(d.top - .028 * u, hem + .18 * u * Math.abs(2 * t - 1) ** 4, f), rz * sin(a) - .034 * u * f];
  };
  patch(T, root, grape, 48, 16, cape, true);
  patch(T, root, wine, 48, 16, (t, f) => { const [x, y, z] = cape(t, f); return [x * .96, y + .012 * u, z * .94]; });
  kit.tube(root, gilt, path(44, t => cape(t, 1)), .014 * u);
  for (const t of [0, 1]) kit.tube(root, magenta, path(17, f => cape(t, f)), .024 * u);
  for (const [t, f, r] of [[.20, .82, .055], [.36, .71, .066], [.48, .86, .05], [.63, .70, .076], [.78, .83, .068]]) {
    const badge = new T.Group();
    const a = mix(.48, -PI - .48, t);
    badge.position.fromArray(cape(t, f));
    badge.rotation.y = PI / 2 - a;
    root.add(badge);
    flatShape(kit, badge, gilt, spark, [0, 0, .016 * u], r * u, .018 * u, 1, -.15);
  }
  const wrap = [[d.hip - .17 * u, d.hipW * 1.15, D * 1.06], [d.waist, s * .78, D * .95],
    [mix(d.waist, d.top, .72), s * .93, D * 1.10], [d.top, s * .78, D * .89]];
  kit.rings(root, ink, wrap, 34);
  const beltY = d.waist + .003 * u, belt = atY(wrap, beltY);
  kit.rings(root, wine, [[beltY - .043 * u, belt[0] + .031 * u, belt[1] + .03 * u],
    [beltY + .057 * u, belt[0] + .025 * u, belt[1] + .02 * u]], 36);
  flatShape(kit, root, gilt, crescent, [0, beltY + .005 * u, belt[1] + .045 * u], .114 * u, .027 * u, 1, .23);
  const c = front(wrap, .016 * u, d.top - .143 * u, .043 * u);
  kit.tube(root, violet, [cape(0, 0), front(wrap, .23 * u, d.top - .108 * u, .035 * u), c,
    front(wrap, -.22 * u, d.top - .118 * u, .035 * u), cape(1, 0)], .026 * u);
  flatShape(kit, root, gilt, star, c, .108 * u, .03 * u);
  for (let i = 0; i < 2; i++) {
    const a = shoulder(d, i, -.03, .021), b = d.elbows[i], w = d.wrists[i];
    loft(T, root, grape, [[a, .142 * u, .153 * u], [between(a, b, .42), .163 * u, .176 * u], [b, .139 * u, .147 * u],
      [between(b, w, .65), .141 * u, .154 * u], [w, .127 * u, .132 * u]]);
    limb(ctx, wine, b, w, [[.75, .152, .162], [.94, .147, .156]]);
    limb(ctx, gilt, b, w, [[.93, .15, .158], [.955, .149, .158]]);
    const [x, y, z] = d.ankles[i];
    kit.sphere(root, ink, [x, .093 * u, z + .078 * u], [.174 * u, .089 * u, .235 * u], 24);
    kit.sphere(root, violet, [x, y + .006 * u, z + .016 * u], [.157 * u, .122 * u, .176 * u], 22);
    flatShape(kit, root, gilt, spark, [x, y + .031 * u, z + .185 * u], .062 * u, .017 * u);
  }
  const wrist = d.wrists[1], hang = offset(wrist, .119 * u, -.092 * u, .080 * u);
  const lantern = offset(hang, .055 * u, -.323 * u, .055 * u);
  kit.tube(root, gilt, path(22, t => offset(hang, .087 * u * cos(PI * 2 * t), .104 * u * sin(PI * 2 * t), .048 * u * cos(PI * 2 * t))), .017 * u);
  kit.tube(root, gilt, [offset(hang, 0, -.104 * u, 0), offset(lantern, 0, .153 * u, 0)], .014 * u);
  loft(T, root, glow, [[offset(lantern, 0, -.141 * u, 0), .008 * u, .008 * u],
    [offset(lantern, 0, -.026 * u, 0), .113 * u, .101 * u], [offset(lantern, 0, .076 * u, 0), .086 * u, .078 * u],
    [offset(lantern, 0, .151 * u, 0), .012 * u, .01 * u]], 8);
  flatShape(kit, root, gilt, star, offset(lantern, 0, 0, .049 * u), .164 * u, .06 * u, 1.05, -.16);
  flatShape(kit, root, glow, star, offset(lantern, 0, 0, .086 * u), .119 * u, .034 * u, 1.05, -.16);
  const tail = path(14, t => offset(lantern, (.104 + .35 * t) * u, (-.061 + .152 * sin(t * PI * .87)) * u, .015 * u));
  kit.tube(root, magenta, tail, .024 * u);
  kit.tube(root, gilt, path(12, t => offset(lantern, (.082 + .32 * t) * u, (-.103 + .121 * sin(t * PI * .81)) * u, .02 * u)), .013 * u);
  flatShape(kit, root, roseLight, spark, tail.at(-1), .066 * u, .023 * u, 1, .21);
  flatShape(kit, root, roseLight, zig, offset(hang, .35 * u, .095 * u, .037 * u), .094 * u, .033 * u, 1, -.41);
  flatShape(kit, root, gilt, zig, offset(hang, .22 * u, .251 * u, .025 * u), .074 * u, .025 * u, 1, .39);
}

export const stylized = {
  jo: {
    name: 'ジョー', latin: 'Jo', style: 'グラフィック・ストリート', group: 'graphic',
    description: '片脚に体重を預ける成人のストリートダンサー。インディゴの大きなボンバーにシトロン色の袖線、銀のファスナー、厚底スニーカーと大ぶりのヘッドホン。',
    accent: '#c7e75d', heads: 5.7,
    body: { shoulder: 1.17, hip: .97, depth: 1.07, thigh: 1.09, arm: 1.08, stance: 1.26, asym: -.67, sleeve: 1, shoe: 1.12, shoeWidth: .83, shoeLength: .92, skirt: 0 },
    palette: { skin: 0xa96e57, hair: 0x27253a, iris: 0xa27051, top: 0x393a8f, bottom: 0x303452, shoe: 0x393a8f, trim: 0xcae860 }, dress: dressJo,
  },
  yui: {
    name: 'ユイ', latin: 'Yui', style: 'セル調・天文工房', group: 'anime',
    description: '観測所で働く成人の技師。群青の非対称ジャケットに白い巻き布付きショーツと濃紺のレギンス。胸に真鍮色の星座章、斜めがけの工具鞄を添えた。',
    accent: '#a8bafc', heads: 5.8,
    body: { shoulder: .96, hip: 1.02, depth: .93, thigh: .90, arm: .91, stance: 1.04, asym: .39, sleeve: 1, shoe: .94, shoeWidth: .76, shoeLength: .88, skirt: 0 },
    palette: { skin: 0xf2c7aa, hair: 0x30364f, iris: 0x666ca2, top: 0x304fac, bottom: 0x262e51, shoe: 0xe9edf5, trim: 0xe8bc6e }, dress: dressYui,
  },
  mio: {
    name: 'ミオ', latin: 'Mio', style: '少女漫画調・苺の茶室', group: 'anime',
    description: '小さな茶室を切り盛りする成人の店主。苺色とクリーム色のパフ袖、花びらのエプロン、細かなひだを取ったベルスカートに背中のリボン。足元はストラップ靴。',
    accent: '#efadba', heads: 5,
    body: { shoulder: .91, hip: 1.07, depth: .98, thigh: .88, arm: .88, stance: .78, asym: .16, sleeve: 0, shoe: .71, shoeWidth: .69, shoeLength: .91, skirt: .55 },
    palette: { skin: 0xf6cdba, hair: 0x754750, iris: 0xb76e81, top: 0xe4a0a7, bottom: 0xb84364, shoe: 0x573344, trim: 0xffecd4 }, dress: dressMio,
  },
  ruru: {
    name: 'ルル', latin: 'Ruru', style: 'ミント色のうさぎ喫茶', group: 'chibi',
    description: '喫茶店の成人マスコット。長さの違う大きな耳のミント色フードに、薔薇色の縁どり。波形のエプロンとうさぎの刺繍、ころんと丸いスリッパ。',
    accent: '#a8dbca', heads: 3.25,
    body: { shoulder: .97, hip: 1.03, depth: 1.10, thigh: .92, arm: .90, stance: .93, asym: -.18, sleeve: 1, shoe: .91, skirt: .45 },
    palette: { skin: 0xffd7c3, hair: 0xb56c78, iris: 0x639187, top: 0x8bd0bd, bottom: 0x82c5b1, shoe: 0x8bd0bd, trim: 0xe6a1af }, dress: dressRuru,
  },
  lumi: {
    name: 'ルミ', latin: 'Lumi', style: '極ちび・宵の星術', group: 'chibi',
    description: '星を案内する小柄な成人の魔法使い。深紫とピンクの曲がり帽子、金の三日月とケープ。彗星の尾を引く星のランタンのそばに、小さな光の稲妻が浮かぶ。',
    accent: '#edacdf', heads: 2.65,
    body: { shoulder: .91, hip: .94, depth: .95, thigh: .91, arm: .91, stance: 1.07, asym: .47, sleeve: 1, shoe: .90, skirt: .38 },
    palette: { skin: 0xf3c2bf, hair: 0x594373, iris: 0xbe77b2, top: 0x35275b, bottom: 0x403264, shoe: 0x35275b, trim: 0xf1c078 }, dress: dressLumi,
  },
};
