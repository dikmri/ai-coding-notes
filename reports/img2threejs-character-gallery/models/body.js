import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createHead } from './head.js';

const HEIGHT = 3.4;
const lerp = (a, b, t) => a + (b - a) * t;
const between = (a, b, t) => a.map((x, i) => lerp(x, b[i], t));

export function makeKit(T, faceted) {
  const vector = point => new T.Vector3(...point);
  const mat = (color, options = {}) => new T.MeshStandardMaterial({
    color, roughness: .72, flatShading: faceted, ...options,
  });
  const mesh = (parent, material, geometry, position = [0, 0, 0]) => {
    const shape = new T.Mesh(geometry, material);
    shape.position.fromArray(position);
    shape.castShadow = true;
    shape.receiveShadow = true;
    parent.add(shape);
    return shape;
  };
  const sphere = (parent, material, position, radii, segments = faceted ? 10 : 24) => {
    const shape = mesh(parent, material, new T.SphereGeometry(1, segments, Math.max(6, segments >> 1)), position);
    shape.scale.fromArray(radii);
    return shape;
  };
  const box = (parent, material, position, [w, h, d], bevel = 0) =>
    mesh(parent, material, bevel ? new RoundedBoxGeometry(w, h, d, 2, bevel) : new T.BoxGeometry(w, h, d), position);
  const tube = (parent, material, points, radius) => {
    const curve = new T.CatmullRomCurve3(points.map(vector));
    return mesh(parent, material, new T.TubeGeometry(curve, Math.max(12, points.length * 6), radius, faceted ? 6 : 9, false));
  };
  const surface = (parent, material, vertices, rows, segments) => {
    const faces = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let j = 0; j < segments; j++) {
        const a = r * segments + j, b = r * segments + (j + 1) % segments;
        faces.push(a, b, b + segments, a, b + segments, a + segments);
      }
    }
    for (let j = 1; j < segments - 1; j++) {
      const last = (rows - 1) * segments;
      faces.push(0, j + 1, j, last, last + j, last + j + 1);
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
    geometry.setIndex(faces);
    geometry.computeVertexNormals();
    return mesh(parent, material, geometry);
  };
  const rings = (parent, material, rows, segments = faceted ? 10 : 32) => {
    const vertices = [];
    for (const [y, rx, rz, z = 0, x = 0] of rows) {
      for (let j = 0; j < segments; j++) {
        const a = Math.PI * 2 * j / segments;
        vertices.push(x + Math.sin(a) * rx, y, z + Math.cos(a) * rz);
      }
    }
    return surface(parent, material, vertices, rows.length, segments);
  };
  const prism = (parent, material, points, depth, z) => {
    const profile = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
    const geo = new T.ExtrudeGeometry(profile, { depth, bevelEnabled: false, curveSegments: 12 });
    return mesh(parent, material, geo, [0, 0, z - depth / 2]);
  };
  const limb = (parent, material, points, radii, start = 0, end = 1) => {
    if (end - start < .001) return null;
    const curve = new T.CatmullRomCurve3(points.map(vector));
    const segments = faceted ? 9 : 20, steps = faceted ? 8 : 18;
    const vertices = [], axis = new T.Vector3(), forward = new T.Vector3();
    for (let i = 0; i <= steps; i++) {
      const t = lerp(start, end, i / steps);
      const center = curve.getPoint(t), tangent = curve.getTangent(t);
      axis.set(1, 0, 0).projectOnPlane(tangent).normalize();
      forward.crossVectors(axis, tangent).normalize();
      const u = t * (radii.length - 1), k = Math.min(Math.floor(u), radii.length - 2);
      const rx = lerp(radii[k][0], radii[k + 1][0], u - k);
      const rz = lerp(radii[k][1], radii[k + 1][1], u - k);
      for (let j = 0; j < segments; j++) {
        const a = 2 * Math.PI * j / segments, x = Math.sin(a) * rx, z = Math.cos(a) * rz;
        vertices.push(center.x + axis.x * x + forward.x * z,
          center.y + axis.y * x + forward.y * z,
          center.z + axis.z * x + forward.z * z);
      }
    }
    return surface(parent, material, vertices, steps + 1, segments);
  };
  return { mat, mesh, sphere, box, tube, rings, prism, limb };
}

function dimensions(spec) {
  const { heads, body = {} } = spec;
  const adult = Math.min(1, Math.max(0, (heads - 2.65) / 4.95));
  const h = HEIGHT / heads, headY = HEIGHT - h;
  const top = headY - lerp(.105, .177, adult);
  const hip = HEIGHT * lerp(.243, .514, adult);
  const waist = lerp(hip, top, .37);
  const shoulder = h * lerp(.40, 1.02, adult) * (body.shoulder ?? 1);
  const hipW = shoulder * lerp(.78, .79, adult) * (body.hip ?? 1);
  const chestD = shoulder * .56 * (body.depth ?? 1);
  const asym = body.asym ?? 0;
  const centers = { shoulder: -asym * .065, hip: asym * .045 };
  const elbows = [], wrists = [], knees = [], ankles = [], shoulders = [], thighs = [];
  for (const s of [-1, 1]) {
    const length = (top - hip) * (body.arm ?? 1);
    const sh = [centers.shoulder + s * shoulder * .91, top - .08 + s * asym * .027, -.035];
    const el = [sh[0] + s * shoulder * (.26 + .052 * s * asym), top - length * .54, .025];
    const wr = [sh[0] + s * shoulder * (.33 - .22 * s * asym), top - length * 1.04, .10 + .12 * s * asym];
    const hipPoint = [centers.hip + s * hipW * .53, hip + .08, 0];
    const knee = [centers.hip + s * hipW * (.49 + .14 * (body.stance ?? 1)), hip * .52, .065 + s * asym * .105];
    const ankle = [centers.hip + s * hipW * .63 * (body.stance ?? 1), .143 * (body.shoe ?? 1), -.037 + s * asym * .115];
    shoulders.push(sh); elbows.push(el); wrists.push(wr); thighs.push(hipPoint); knees.push(knee); ankles.push(ankle);
  }
  return { adult, h, headY, top, waist, hip, shoulder, hipW, chestD, asym, centers, shoulders, elbows, wrists, thighs, knees, ankles };
}

export function createCharacter(T, spec) {
  const root = new T.Group();
  root.name = spec.id;
  const body = spec.body ?? {}, p = spec.palette, d = dimensions(spec);
  const { h, headY, top, waist, hip, shoulder, hipW, chestD, centers, adult } = d;
  const kit = makeKit(T, spec.id === 'kai');
  const { mat, sphere, rings, limb, box } = kit;
  const skin = mat(p.skin, {roughness: .59});
  const topMat = mat(p.top), bottom = mat(p.bottom), shoe = mat(p.shoe, {roughness: .52});
  const sole = mat(new T.Color(p.shoe).multiplyScalar(.54));
  const trim = mat(p.trim);
  const hem = lerp(hip, waist, .13);
  const chest = lerp(waist, top, .60);
  rings(root, topMat, [
    [hem, hipW * .92, chestD * .83, .0, centers.hip],
    [waist, hipW * .88, chestD * .81],
    [lerp(waist, chest, .48), shoulder * .81, chestD * .95, .016],
    [chest, shoulder * .92, chestD, .012],
    [top - .055, shoulder * .97, chestD * .83, -.027, centers.shoulder],
    [top, shoulder * .82, chestD * .72, -.032, centers.shoulder],
    [top + .052, h * .238, h * .176, -.025, centers.shoulder],
  ]);
  rings(root, skin, [
    [top - .017, h * .222, h * .179, -.032, centers.shoulder],
    [lerp(top, headY, .42), h * .193, h * .162, -.033],
    [headY - .029 * h, h * .177, h * .151, -.042],
    [headY + .166 * h, h * .183, h * .151, -.032],
  ]);
  if (body.skirt) {
    const bottomY = hip * (1 - body.skirt);
    rings(root, bottom, [
      [bottomY, hipW * (1 + body.skirt * .62), chestD * (1 + body.skirt * .42)],
      [lerp(bottomY, hip, .34), hipW * 1.16, chestD * 1.1],
      [hip + .038, hipW, chestD * .92, -.015, centers.hip],
      [hem + .015, hipW * .88, chestD * .82, -.015, centers.hip],
    ]);
  } else {
    rings(root, bottom, [
      [hip - .155, hipW * .93, chestD * .81, -.013, centers.hip],
      [hip + .045, hipW, chestD * .94, -.015, centers.hip],
      [hem + .025, hipW * .93, chestD * .83, -.015, centers.hip],
    ]);
  }
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? -1 : 1;
    const [sh, el, wr] = [d.shoulders[i], d.elbows[i], d.wrists[i]];
    const width = shoulder * .25 * (body.armWidth ?? 1);
    const armPath = [between(sh, [centers.shoulder, sh[1], sh[2]], .055),
      between(sh, el, .4), el, between(el, wr, .42), wr];
    const armRadii = [[width*.83,width*.84],[width,width*.92],[width*.68,width*.69],[width*.74,width*.7],[width*.51,width*.51]];
    const sleeve = Math.max(0, Math.min(1, body.sleeve ?? 1));
    if (sleeve < 1) limb(root, skin, armPath, armRadii, Math.max(0, sleeve-.018));
    if (sleeve > 0) {
      const clothRadii = armRadii.map(([a,b]) => [a*1.17,b*1.20]);
      limb(root, topMat, armPath, clothRadii, 0, sleeve);
    }
    const handLen = lerp(.19, .17, adult) * (body.arm ?? 1);
    const handCenter = [wr[0] + s*.025, wr[1]-handLen*.36, wr[2]+.012];
    const palm = sphere(root, skin, handCenter, [width*.56,handLen*.52,width*.60]);
    palm.rotation.z = s*.16;
    const thumb = sphere(root, skin, [handCenter[0]-s*width*.41,handCenter[1]+handLen*.03,handCenter[2]+width*.35],
      [width*.29,handLen*.235,width*.32]);
    thumb.rotation.z = -s*.52;
    const ankle = d.ankles[i], knee = d.knees[i], t = d.thighs[i];
    const thigh = hipW * .52 * (body.thigh ?? 1);
    const shin = thigh * lerp(.83, .72, adult);
    limb(root, bottom, [t,between(t,knee,.41),knee,between(knee,ankle,.45),ankle],
      [[thigh,thigh*.96],[thigh*.95,thigh*.99],[shin*.86,shin*.88],[shin,shin*.91],[shin*.65,shin*.70]]);
    const bootH = .15 * (body.shoe ?? 1);
    const bootW = Math.max(.16, hipW*.70) * (body.shoeWidth ?? 1);
    const bootL = Math.max(.305, chestD * 1.43) * (body.shoeLength ?? 1);
    const z = ankle[2] + bootL * .20;
    const base = box(root, sole, [ankle[0], .038, z], [bootW*1.05,.076,bootL*1.035], .023);
    const upper = sphere(root, shoe, [ankle[0], bootH*.66, z], [bootW*.51,bootH*.58,bootL*.52]);
    const heel = sphere(root, shoe, [ankle[0], bootH*.83, z-bootL*.18], [bootW*.46,bootH*.71,bootL*.32]);
    for (const part of [base,upper,heel]) part.rotation.y = s * .13;
    if (spec.group === 'graphic') box(root, trim, [ankle[0], .069, z+bootL*.48], [bootW*.68,.030,.018], .006);
  }
  const head = new T.Group();
  head.name = 'head-height-unit';
  head.scale.setScalar(h);
  head.position.set(-d.asym*.069,headY,.008);
  head.rotation.set(.015 * d.asym, .075 * d.asym, .056 * d.asym);
  const face = createHead(T, spec);
  head.add(face.root);
  root.add(head);
  spec.dress({T,root,head,d,kit});
  return {root, headUnit: h, faceCenter: [head.position.x, headY + h*.48, .04], pose: face.pose};
}
