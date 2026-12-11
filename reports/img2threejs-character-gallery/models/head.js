// Portraits are modeled in head units. The angle convention is zero at the
// forehead, pi at the nape, so both fitted hair and facial features share a scalp.
const PI = Math.PI;
const TAU = 2 * PI;
const { abs, cos, sin, sqrt, exp, max, min, pow } = Math;
const clamp = (v, lo = 0, hi = 1) => min(hi, max(lo, v));
const mix = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);
const bell = t => exp(-t * t);
const gauss = (x, y, a, b, w, h) => bell((x - a) / w) * bell((y - b) / h);
const NOSE_DEPTH = {ren:.093,noa:.079,isaac:.114,kai:.105,sana:.092,jo:.084};

// y, half width, depth of the side plane, front radius, back radius.
const ADULT = [
  [0, 0, .090, 0, 0], [.030, .108, .049, .115, .088],
  [.079, .174, .019, .203, .173], [.141, .226, .002, .243, .228],
  [.225, .267, -.013, .259, .282], [.321, .292, -.024, .274, .319],
  [.421, .320, -.027, .289, .342], [.535, .342, -.030, .296, .350],
  [.651, .349, -.033, .315, .353], [.760, .330, -.037, .321, .338],
  [.858, .281, -.039, .287, .292], [.932, .211, -.042, .218, .224],
  [.979, .126, -.044, .128, .134], [1, 0, -.045, 0, 0],
];
const ROUND = [
  [0, 0, .113, 0, 0], [.033, .177, .071, .114, .091],
  [.093, .301, .033, .181, .173], [.181, .389, .003, .236, .248],
  [.284, .462, -.021, .285, .317], [.421, .507, -.038, .323, .361],
  [.553, .526, -.052, .340, .386], [.688, .514, -.059, .349, .388],
  [.798, .463, -.063, .323, .361], [.893, .370, -.066, .266, .301],
  [.957, .252, -.067, .188, .211], [.988, .132, -.068, .103, .116],
  [1, 0, -.068, 0, 0],
];

const DESIGN = {
  // The hairline samples run from forehead to nape; sculpt is cheek-width
  // adjustment, cheek projection, chin width adjustment, and chin projection.
  ren:   { skin:0xc38d6f, hair:0x241c21, iris:0x55463a, w:.99, jaw:1.03, sculpt:[-.019,.047,.074,.011], eye:[.140,.562,.074,.024,.018,.008], mouth:[.254,.089,.002], edge:[.790,.807,.758,.624,.485,.395,.392], part:-.049, lift:.055 },
  noa:   { skin:0xd39e82, hair:0x281f29, iris:0x715446, w:.99, jaw:.94, sculpt:[-.014,.038,-.018,.001], eye:[.139,.565,.074,.028,.022,.011], mouth:[.266,.083,.008], edge:[.805,.824,.774,.654,.474,.372,.353], part:.029, lift:.047 },
  isaac: { skin:0xca977f, hair:0x9b9da1, iris:0x627d7d, w:1.035, jaw:1.04, sculpt:[-.008,.055,.038,.017], eye:[.145,.561,.072,.022,.018,-.003], mouth:[.244,.094,-.003], edge:[.856,.928,.868,.630,.493,.385,.375], part:.042, lift:.035 },
  kai:   { skin:0xd9916e, hair:0x985035, iris:0x7e5b44, w:1.01, jaw:.99, sculpt:[.020,.043,.024,-.007], eye:[.143,.561,.078,.030,.023,.010], mouth:[.255,.086,.012], edge:[.788,.801,.755,.648,.537,.436,.433], part:-.034, lift:.056 },
  sana:  { skin:0xa76c54, hair:0x652f2d, iris:0x543e32, w:1.015, jaw:.93, sculpt:[.052,.060,-.032,.006], eye:[.150,.571,.080,.028,.022,.013], mouth:[.267,.090,.009], edge:[.803,.812,.746,.620,.451,.360,.340], part:.030, lift:.058 },
  jo:    { skin:0x815642, hair:0x221c25, iris:0x563e35, w:1.045, jaw:1.04, sculpt:[.024,.051,.058,.013], eye:[.147,.565,.077,.027,.022,.008], mouth:[.263,.095,.007], edge:[.810,.810,.770,.655,.506,.409,.403], part:0, lift:.069 },
  yui:   { skin:0xf0c3ad, hair:0x362b50, iris:0x6951a2, anime:true, w:1.13, jaw:.92, sculpt:[-.015,.023,-.085,.012], eye:[.177,.538,.116,.066,.047,.019], mouth:[.258,.056,.004], edge:[.806,.761,.590,.283,.199,.187,.189], part:-.025, lift:.053, hem:.068 },
  mio:   { skin:0xe9b09e, hair:0x925264, iris:0x905b70, anime:true, w:1.16, jaw:.94, sculpt:[.013,.030,-.029,.004], eye:[.180,.548,.118,.059,.052,-.006], mouth:[.263,.058,.011], edge:[.806,.759,.581,.332,.244,.179,.171], part:.033, lift:.064, hem:.051 },
  ruru:  { skin:0xf4c1a5, hair:0xd29662, iris:0xa85b51, anime:true, round:true, w:1.06, jaw:1.02, sculpt:[.040,.038,.025,-.004], eye:[.222,.506,.147,.080,.065,.008], mouth:[.254,.070,.017], edge:[.781,.769,.673,.472,.366,.318,.315], part:-.011, lift:.051, hem:.018 },
  lumi:  { skin:0xf0c6b9, hair:0x8b9dd1, iris:0x557ba9, anime:true, round:true, w:1.12, jaw:.99, sculpt:[-.010,.025,-.048,.009], eye:[.237,.517,.151,.081,.070,.014], mouth:[.250,.069,.009], edge:[.815,.788,.656,.481,.373,.333,.334], part:.017, lift:.050, hem:.025 },
};

function profileAt(profile, y, field) {
  let i = 0;
  while (i < profile.length - 2 && y > profile[i + 1][0]) ++i;
  const a = profile[i], b = profile[i + 1];
  const p = profile[max(i - 1, 0)], q = profile[min(i + 2, profile.length - 1)];
  const d = b[0] - a[0], t = (y - a[0]) / d;
  const aSlope = (b[field] - p[field]) / (b[0] - p[0]);
  const bSlope = (q[field] - a[field]) / (q[0] - a[0]);
  return mix(a[field], b[field], ease(t)) + d * t * (1 - t) * (aSlope * (1 - t) - bSlope * t);
}

export function createHead(T, spec) {
  const root = new T.Group();
  const id = spec?.id ?? 'ren';
  const d = Object.hasOwn(DESIGN, id) ? DESIGN[id] : DESIGN.ren;
  const skin = new T.Color(spec?.palette?.skin ?? d.skin);
  const hair = new T.Color(spec?.palette?.hair ?? d.hair);
  const iris = new T.Color(spec?.palette?.iris ?? d.iris);
  const makeColor = value => new T.Color(value);
  const tinted = (a, b, t) => a.clone().lerp(b, t);
  const warm = makeColor(0xbf625d);
  const umber = makeColor(0x5a353b);
  const ivory = makeColor(0xffffff);
  const material = (color, roughness = .75, metallic = 0) => new T.MeshStandardMaterial({color, roughness, metalness:metallic});
  const colors = (roughness, side = T.FrontSide) => new T.MeshStandardMaterial({vertexColors:true, roughness, side});
  const faceMat = colors(.79);
  const featureMat = colors(.72, T.DoubleSide);
  const hairMat = colors(.61, T.DoubleSide);
  const profile = d.round ? ROUND : ADULT;
  const [eyeX, eyeY, eyeW, eyeUp, eyeDown, eyeTilt] = d.eye;
  const [mouthY, mouthW, smile] = d.mouth;
  const [cheekWidth, cheekDepth, chinWidth, chinDepth] = d.sculpt;
  const noseY = d.anime ? (d.round ? .369 : .393) : id === 'isaac' ? .403 : id === 'jo' ? .409 : .427;
  const noseW = d.anime ? (d.round ? .044 : .035) : id === 'jo' ? .063 : id === 'isaac' ? .052 : .048;
  const bridgeW = d.anime ? .035 : id === 'isaac' ? .049 : .041;
  const tipHeight = d.anime ? (d.round ? .039 : .055) : NOSE_DEPTH[id];
  const lidTone = d.anime ? tinted(hair, umber, .25).multiplyScalar(.55) : tinted(skin, umber, .73);
  const upperLip = tinted(skin, warm, d.anime ? .22 : .33).multiplyScalar(.88);
  const lowerLip = tinted(skin, warm, d.anime ? .23 : .30);
  const creaseTone = tinted(upperLip, umber, d.anime ? .38 : .48);
  const browTone = tinted(hair, skin, id === 'isaac' ? .15 : .08).multiplyScalar(.88);
  const cheekTint = tinted(skin, warm, d.anime ? .35 : .16);
  const eyeWarm = tinted(skin, umber, .17);
  const stubbleTone = id === 'ren' ? tinted(skin,hair,.39) : null;
  const lowerLidTone = tinted(lidTone,warm,.35);
  const hairShade = hair.clone().multiplyScalar(.59);
  const hairLight = tinted(hair, makeColor(0xc9b2b9), id === 'lumi' ? .28 : id === 'isaac' ? .36 : .14);
  const [cheekW, cheekH] = d.round ? [.327,.374] : [.205,.426];

  function width(y) {
    const fullness = 1 + (d.jaw - 1) * bell((y-.167)/.245)
      + cheekWidth * bell((y-.428)/.145) + chinWidth * bell((y-.099)/.083);
    return profileAt(profile,y,1) * d.w * fullness;
  }

  function relief(x, y) {
    const u = abs(x);
    // Bridge, tip, alar wings and philtrum share the same skin surface.
    let z = gauss(u,y,0,noseY + .104,bridgeW,.121) * tipHeight * (d.anime ? .25 : .48)
      + gauss(u,y,0,noseY,noseW * (d.anime ? .71 : .87),d.anime ? .039 : .057) * tipHeight
      + gauss(u,y,noseW * .70,noseY - .025,noseW * .49,.031) * tipHeight * .42;
    z += gauss(u,y,cheekW,cheekH,d.round ? .142 : .104,.092) * cheekDepth;
    z += gauss(u,y,0,.112,.085,.069) * chinDepth;
    z -= gauss(u,y,eyeX,eyeY,eyeW * 1.09,d.anime ? .084 : .055) * (d.anime ? .016 : .046);
    z += gauss(u,y,eyeX,eyeY + (d.anime ? .096 : .062),eyeW * 1.15,.044) * (d.anime ? .009 : .035);
    z += gauss(u,y,.014,mouthY + .064,.011,.043) * (d.anime ? .002 : .011);
    z += gauss(u,y,0,mouthY,mouthW * .92,.051) * (d.anime ? .009 : .027);
    z -= gauss(u,y,0,mouthY - .059,mouthW,.026) * (d.anime ? .005 : .014);
    return z;
  }

  function front(x, y, w = width(y)) {
    const depth = profileAt(profile,y,2);
    const edge = w > 0 ? 1 - clamp(abs(x) / w) ** 2 : 0;
    return depth + profileAt(profile,y,3) * pow(edge,d.anime ? .34 : .41)
      + relief(x,y) * min(1,edge * 4);
  }

  function around(y, a) {
    const w = width(y), x = w * sin(a), facing = cos(a);
    const z = facing >= 0 ? front(x,y,w) : profileAt(profile,y,2) + profileAt(profile,y,4) * facing;
    return [x,y,z];
  }

  function sheet(name, cols, rows, mat, vertex, wrap = false, reverse = false, poles = false) {
    const stride = cols + (wrap ? 0 : 1);
    const count = poles ? stride * (rows - 1) + 2 : stride * (rows + 1);
    const positions = new Float32Array(count * 3), pigment = new Float32Array(count * 3);
    const index = new Uint16Array(cols * (rows - (poles ? 1 : 0)) * 6);
    const isPole = j => poles && (j === 0 || j === rows);
    const offset = (i,j) => isPole(j) ? (j === 0 ? 0 : count - 1) : (poles ? 1 + (j - 1) * stride : j * stride) + i;
    let at = 0;
    for (let j = 0; j <= rows; ++j) for (let i = 0; i < (isPole(j) ? 1 : stride); ++i) {
      const [x,y,z,c] = vertex(i / cols, j / rows);
      positions[at] = x; pigment[at++] = c.r;
      positions[at] = y; pigment[at++] = c.g;
      positions[at] = z; pigment[at++] = c.b;
    }
    at = 0;
    function triangle(a,b,c) {
      if (a === b || b === c || c === a) return;
      index[at++] = a; index[at++] = reverse ? c : b; index[at++] = reverse ? b : c;
    }
    for (let j = 0; j < rows; ++j) for (let i = 0; i < cols; ++i) {
      const next = (i + 1) % stride;
      const a = offset(i,j), b = offset(next,j), c = offset(i,j+1), e = offset(next,j+1);
      triangle(a,b,c); triangle(b,e,c);
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position',new T.BufferAttribute(positions,3));
    geometry.setAttribute('color',new T.BufferAttribute(pigment,3));
    geometry.setIndex(new T.BufferAttribute(index,1));
    geometry.computeVertexNormals();
    const mesh = new T.Mesh(geometry,mat);
    mesh.name = name;
    root.add(mesh);
    return mesh;
  }

  function complexion(x,y,facing) {
    const cheek = gauss(abs(x),y,cheekW,cheekH - (d.anime ? .017 : 0),d.anime ? .095 : .113,.080);
    const nose = gauss(x,y,0,noseY,noseW * 1.2,.052);
    const orbit = gauss(abs(x),y,eyeX,eyeY + .011,eyeW * 1.07,.053);
    let color = tinted(skin,cheekTint,clamp(facing * (cheek * (d.anime ? .98 : .72) + nose * .63)));
    color.lerp(eyeWarm,facing * orbit * .60);
    if (stubbleTone && facing > 0) {
      const field = gauss(abs(x),y,.072,.142,.146,.135) + .50 * gauss(abs(x),y,.232,.242,.040,.148);
      const grain = .72 + .18 * sin(x * 384 + y * 490) + .10 * cos(x * 514 - y * 527);
      color.lerp(stubbleTone,clamp(facing * (field - .15) * grain));
    }
    if (id === 'jo') color.multiplyScalar(1 + .058 * facing * bell((x / .18)) * bell((y - .706) / .146));
    return color;
  }

  sheet('Continuous facial sculpt',112,84,faceMat,(u,v) => {
    const y = (1 - cos(PI * v)) * .5, a = TAU * u;
    const p = around(y,a);
    return [...p,complexion(p[0],y,max(0,cos(a)))];
  },true,false,true);

  // Height fields for orbital openings. All eye layers are sampled against
  // the same lid boundary, with the sclera curving back into the socket.
  const blinking = [];
  function eye(side) {
    const axis = x => (side * x - eyeX) / eyeW;
    const mid = u => eyeY + eyeTilt * u;
    function opening(u) {
      const shape = pow(max(0,1 - u * u),d.anime ? .60 : .73);
      const weight = 1 + (d.anime ? .072 : .13) * u;
      return [mid(u) - eyeDown * shape * (2 - weight),mid(u) + eyeUp * shape * weight];
    }
    function eyeZ(x,y) {
      const u = axis(x), [lo,hi] = opening(u);
      const drop = hi - lo;
      const q = drop > 0 ? clamp((y - lo) / drop) : .5;
      const mound = sqrt(max(0,(1 - u * u) * 4 * q * (1 - q)));
      return front(x,y) + .0037 + mound * (d.anime ? .027 : .012);
    }
    function addBlink(mesh, setback = 0) {
      const pos = mesh.geometry.getAttribute('position');
      const base = pos.array.slice();
      const shut = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; ++i) {
        const x = base[3 * i], u = axis(x);
        const y = mid(u) - eyeDown * .35 + (base[3 * i + 1] - mid(u)) * .023;
        shut[i * 2] = y;
        shut[i * 2 + 1] = front(x,y) + .005 - setback;
      }
      pos.setUsage(T.DynamicDrawUsage);
      blinking.push({pos,base,shut});
    }
    const sclera = makeColor(d.anime ? 0xffece8 : 0xeadfd7);
    const scleraShade = makeColor(d.anime ? 0x957d9d : 0xa77d7b);
    addBlink(sheet('Inset sclera',30,8,featureMat,(s,t) => {
      const u = side * (2 * s - 1), x = side * (eyeX + eyeW * u);
      const [lo,hi] = opening(u), y = mix(lo,hi,t);
      const shading = .38 * pow(t,3) + .36 * pow(abs(u),4);
      return [x,y,eyeZ(x,y),tinted(sclera,scleraShade,shading)];
    }),.005);

    // The iris is radial, but the limbal ring is cropped by the same lid as
    // the whites. This preserves an iris silhouette without raised eyeballs.
    const irX = side * (eyeX - eyeW * (d.anime ? .046 : .059));
    const irY = eyeY + (eyeUp - eyeDown) * .20;
    const irW = eyeW * (d.anime ? (d.round ? .58 : .55) : .42);
    const irH = d.anime ? (eyeUp + eyeDown) * .58 : irW;
    const limbus = tinted(iris,makeColor(0x1b1928),.65).multiplyScalar(.70);
    const jewel = tinted(iris,makeColor(d.anime ? 0xffcdb2 : 0xc8b283),d.anime ? .33 : .19);
    const pupil = makeColor(d.anime ? 0x241b36 : 0x211a20);
    addBlink(sheet('Limbal ring and iris',56,18,featureMat,(s,r) => {
      const a = TAU * s, radial = max(.0001,r);
      const x = irX + cos(a) * irW * radial, u = axis(x), [lo,hi] = opening(u);
      const y = clamp(irY + sin(a) * irH * radial,lo + .0006,hi - .0006);
      const ray = .057 * sin(a * 19 + r * 2.8) + .033 * cos(a * 31);
      const light = .15 + (1 - sin(a)) * (d.anime ? .30 : .13) + ray;
      const chroma = tinted(iris,jewel,light);
      chroma.multiplyScalar(1 - max(0,sin(a)) * .26);
      chroma.lerp(limbus,ease(clamp((r - .78) / .22)));
      chroma.lerp(pupil,1 - ease(clamp((r - (d.anime ? .38 : .35)) / .16)));
      return [x,y,eyeZ(x,y) + .002,chroma];
    },true),.006);

    function shine(x0,y0,w,h,color) {
      addBlink(sheet('Eye catchlight',18,3,featureMat,(s,r) => {
        const a = TAU * s, x = x0 + cos(a) * r * w;
        const y = y0 + sin(a) * r * h;
        return [x,y,eyeZ(x,y) + .0036,color];
      },true),.007);
    }
    shine(irX - irW * .26,irY + irH * .23,irW * (d.anime ? .25 : .18),irH * (d.anime ? .20 : .16),ivory);
    if (d.anime) shine(irX + irW * .33,irY - irH * .34,irW * .115,irH * .10,tinted(ivory,jewel,.33));

    addBlink(sheet('Upper lash and eyelid rim',36,4,featureMat,(s,t) => {
      const u = side * (2 * s - 1), x = side * (eyeX + eyeW * u);
      const [,hi] = opening(u), arch = pow(max(0,1 - u * u),.43);
      const taper = arch * (d.anime ? .0135 + max(0,u) * .010 : .0062);
      const y = hi + mix(-taper * .40,taper,t);
      return [x,y,eyeZ(x,y) + .0036,tinted(lidTone,skin,d.anime ? .05 * t : .49 * t)];
    }));
    addBlink(sheet('Lower rim',30,3,featureMat,(s,t) => {
      const u = side * (2 * s - 1), x = side * (eyeX + eyeW * u);
      const [lo] = opening(u), taper = sqrt(max(0,1-u*u)) * (d.anime ? .0057 : .0045);
      const y = lo + mix(-taper,taper * .3,t);
      const color = tinted(skin,lowerLidTone,(d.anime ? .61 : .36) * t * (.65 + .35 * u));
      return [x,y,eyeZ(x,y) + .0028,color];
    }),.002);
    if (d.anime) {
      addBlink(sheet('Tapered outer flick',9,3,featureMat,(s,t) => {
        const x = side * (eyeX + eyeW + .025 * s);
        const y = mid(1) + .021 * s - (1 - s) * .009 * t;
        return [x,y,front(x,y) + .006,lidTone];
      }));
    }

    sheet('Shaped eyebrow',28,4,featureMat,(s,t) => {
      const u = side * (2 * s - 1), x = side * (eyeX + u * eyeW * 1.03);
      const arch = max(0,1 - (u - .11) ** 2);
      const offset = d.anime ? (d.round ? .123 : .100) : .073;
      const thick = (d.anime ? .011 : id === 'jo' ? .019 : .016) * pow(max(0,1-u*u),.55);
      const y = eyeY + offset + arch * (id === 'isaac' ? .013 : .022) + (eyeTilt * .87 - .004) * u + (t - .5) * thick;
      const thread = d.anime ? .06 : .065 + .095 * sin(s * 115 + t * 2);
      return [x,y,front(x,y) + .0039,tinted(browTone,skin,.12 * abs(2*t-1) + thread)];
    });
  }
  eye(-1); eye(1);

  function markings(name, x0, y0, w, h, tone, tilt = 0, curve = 0) {
    sheet(name,18,4,featureMat,(s,t) => {
      const u = 2*s - 1, x = x0 + u*w;
      const y = y0 + tilt*u + curve*u*u + (2*t-1) * h * sqrt(max(0,1-u*u));
      return [x,y,front(x,y) + .0022,tinted(tone,skin,.40 * abs(2*t-1) + .37 * pow(abs(u),4))];
    });
  }
  for (const side of [-1,1]) {
    markings('Nostril',side * noseW * (d.anime ? .26 : .65),noseY - (d.anime ? .030 : .035),noseW * (d.anime ? .23 : .265),d.anime ? .0026 : .0053,tinted(skin,umber,d.anime ? .47 : .76),side * .0036,-.0018);
    if (id === 'isaac') {
      markings('Lower lid crease',side * .162,.513,.059,.0024,eyeWarm,side * .006,.008);
      markings('Outer eye crease',side * .243,.550,.031,.0023,eyeWarm,-side * .007,.002);
      markings('Nasolabial fold',side * .095,.328,.025,.0029,eyeWarm,-side * .025,.002);
    }
  }
  if (id === 'isaac') {
    markings('Forehead crease',.010,.744,.113,.0028,eyeWarm,.001,-.009);
    markings('Forehead crease',-.021,.785,.082,.0021,eyeWarm,-.001,-.008);
  }
  if (id === 'kai') {
    for (const side of [-1,1]) for (let i = 0; i < 5; ++i) {
      markings('Freckle',side * (.105 + i * .026),.440 + sin(i * 2.3 + side) * .012,.0036 + (i % 2) * .0012,.0030,tinted(skin,umber,.43));
    }
  }

  const mouthHeight = d.anime ? (d.round ? .011 : .0085) : id === 'jo' ? .017 : .013;
  for (const upper of [true,false]) {
    sheet(upper ? 'Upper lip' : 'Lower lip',32,7,featureMat,(s,t) => {
      const u = 2*s-1, x = mouthW*u, a = abs(u);
      const falloff = max(0,1-u*u);
      const seam = mouthY + smile*u*u + (upper ? .0009 : -.0010) * falloff - .0027 * bell(u / .18);
      const cupid = upper ? .77 + .34 * bell((a - .29) / .19) : 1;
      const y = seam + (upper ? 1 : -1) * t * mouthHeight * pow(falloff,.71) * cupid;
      const bulb = sin(PI * t) * falloff * (upper ? .0030 : .0063);
      const pigment = tinted(t === 0 ? creaseTone : upper ? upperLip : lowerLip,skin,ease(t) * .73 + a*a*.13);
      return [x,y,front(x,y) + (.001 + bulb) * falloff,pigment];
    });
  }
  markings('Lip seam',0,mouthY - .001,mouthW,d.anime ? .0025 : .0027,creaseTone,0,smile);

  function ear(side) {
    const x0 = side * (width(.491) - (d.round ? .014 : .008));
    const h = (id === 'isaac' ? .105 : d.round ? .074 : .089), w = d.round ? .054 : .050;
    const earShell = (side, a, r) => {
      const y = .475 + h * sin(a) * r;
      const x = x0 + side * (w * (cos(a) * r * (.87 + .18 * sin(a)) + .33) + .018 * (y - .475));
      const bowl = .034 * bell((r - .79)/.22) - .015 * bell(r/.48);
      return [x,y,-.018 - .18 * (y - .475) - side * (x-x0) * .41 + bowl];
    };
    sheet('Auricle and concha',38,12,featureMat,(s,r) => {
      const a = TAU*s, [x,y,z] = earShell(side,a,r);
      return [x,y,z,tinted(skin,cheekTint,.32 + .32 * bell(r/.70))];
    },true,true);
    const backSkin = tinted(skin,eyeWarm,.42);
    sheet('Back of ear',30,9,featureMat,(s,r) => {
      const a = TAU*s, [x,y,z] = earShell(side,a,r);
      return [x,y,z - (1 - r*r) * .057,backSkin];
    },true);
    if (side === 1 && (id === 'jo' || id === 'sana')) {
      const stud = new T.Mesh(new T.SphereGeometry(.012,12,8),material(id === 'sana' ? 0xe4b56c : 0xd9ced4,.36,.44));
      stud.position.set(x0 + side*.026,.417,-.015);
      root.add(stud);
    }
  }
  ear(-1); ear(1);

  function edgeAt(angle) {
    const wrapped = abs(angle % TAU);
    const u = min(wrapped, TAU - wrapped) / PI * (d.edge.length - 1);
    const i = min(d.edge.length - 2, Math.floor(u));
    return mix(d.edge[i],d.edge[i+1],ease(u - i)) + d.part * sin(angle) + .026 * d.lift * sin(angle * 11);
  }

  function scalpSample(a,t) {
    const edge = edgeAt(a), y = 1 - (1 - edge) * t*t;
    const p = around(y,a);
    const hem = (d.hem ?? 0) * ease(clamp((t-.66)/.34)) * ease(clamp((abs(sin(a/2))-.16)/.63));
    const noise = .57 * sin(a * 23 + t * 9) + .32 * sin(a * 35 - t * 14) + .11 * cos(a * 57 + t * 16);
    const bulk = d.lift * ease(clamp((1-t) * 5.8)) * (1 + (d.anime ? .045 : .13) * noise * t) + hem;
    p[0] += sin(a) * (bulk * t - .002);
    p[1] += bulk * (1 - t*.83);
    p[2] += cos(a) * (bulk * t - .002);
    return p;
  }

  sheet('Sculpted hair cap',102,27,hairMat,(s,v) => {
    const a = TAU*s, t = 1-v;
    const p = scalpSample(a,t);
    const flow = .52*sin(a*22 + 8*t + cos(t*3.4)) + .26*cos(a*33 - 12*t) + .22*sin(a*53 + 16*t);
    const tone = .60 + (d.anime ? .075 : .16)*flow + .12 * max(0,cos(a+.55)) - .19*t*t;
    return [...p,tinted(hairShade,hairLight,clamp(tone))];
  },true);

  // Cross sections of the locks are elliptical. Broad profile changes read as
  // hair masses, finer color changes follow the strands rather than the UV seam.
  function lock(name, guides, w, thickness, tint = hair, options = {}) {
    const curve = new T.CatmullRomCurve3(guides.map(p => new T.Vector3(...p)));
    const sections = options.sections ?? 22, hoops = options.hoops ?? 12;
    const normalHint = new T.Vector3(...(options.facing ?? [0,0,1]));
    const center = new T.Vector3(), tangent = new T.Vector3();
    const cross = new T.Vector3(), normal = new T.Vector3();
    const shade = tint.clone().multiplyScalar(.50);
    const light = tinted(tint,hairLight,.68);
    let previous = -1;
    let scale;
    return sheet(name,hoops,sections,hairMat,(u,v) => {
      if (v !== previous) {
        previous = v;
        curve.getPoint(v,center); curve.getTangent(v,tangent);
        cross.crossVectors(normalHint,tangent);
        if (cross.lengthSq() < .000001) cross.crossVectors(new T.Vector3(0,1,0),tangent);
        cross.normalize(); normal.crossVectors(tangent,cross).normalize();
        const taper = pow(max(.0001,1-v),options.taper ?? .55);
        scale = taper * mix(options.start ?? .35,1,ease(clamp(v*5.3)));
      }
      const a = TAU*u, c = cos(a), s = sin(a);
      const strand = sin(a*5 + 2*v) * .045 + cos(a*9 - 5*v) * .022;
      const tone = tint === hair ? .63 : .69;
      const pigment = tinted(shade,light,clamp(tone + s*.23 + strand - v*.085));
      const b = w * c * scale, rise = thickness * s * scale;
      return [center.x+b*cross.x+rise*normal.x,center.y+b*cross.y+rise*normal.y,center.z+b*cross.z+rise*normal.z,pigment];
    },true);
  }

  function bang(guides,w,h,tint = hair,options = {}) {
    return lock('Layered fringe',guides.map(([x,y,z]) => [x,y,front(x,y)+z]),w,h,tint,options);
  }

  function makeBun(name, pos, radii, seed, twist, tilt = 0) {
    const phase = seed * 1.913;
    const small = max(...radii) < .10;
    const mesh = sheet(name,small ? 28 : 38,small ? 14 : 22,hairMat,(u,v) => {
      const a = TAU*u, y = -cos(PI*v), r = sin(PI*v);
      const turn = a * twist + y * 4.9 + 1.4*sin(a*2 + phase);
      const texture = .59 * sin(turn) + .27 * sin(turn*2 + phase) + .14*cos(a*17 - y*11 + phase);
      const volume = 1 + (.085*texture + .043*sin(a*3 + 4*y + phase)) * r;
      const tone = .57 + .13*texture + .13*y + .12*cos(a+.9)*r;
      return [radii[0]*sin(a)*r*volume,radii[1]*y,radii[2]*cos(a)*r*volume,tinted(hairShade,hairLight,clamp(tone))];
    },true);
    mesh.position.set(...pos);
    mesh.rotation.z = tilt;
    return mesh;
  }

  function detailTube(name, points, radius, mat, closed = false) {
    const count = closed ? 64 : max(10,points.length * 3);
    const curve = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)),closed);
    const mesh = new T.Mesh(new T.TubeGeometry(curve,count,radius,7,closed),mat);
    mesh.name = name;
    root.add(mesh);
    return mesh;
  }

  function hairSweep(paths, width0, thickness, options) {
    for (let i = 0; i < paths.length; ++i) {
      const p = paths[i].map(([a,t,lift = 0]) => {
        const [x,y,z] = scalpSample(a,t);
        return [x + sin(a)*lift,y + lift*.3,z + cos(a)*lift];
      });
      lock('Combed ridge',p,width0 * (.80 + (i % 3)*.13),thickness,i % 3 === 1 ? tinted(hair,hairLight,.21) : hair,options);
    }
  }

  switch (id) {
    case 'ren': {
      hairSweep([
        [[5.57,.43],[5.97,.51],[.35,.69],[.68,.87],[.90,.98]],
        [[5.43,.47],[5.90,.65],[.22,.79],[.51,.95]],
        [[5.35,.54],[5.83,.72],[.09,.86],[.39,.99]],
        [[5.43,.69],[5.74,.80],[6.14,.91],[.20,.99]],
        [[5.55,.78],[5.79,.89],[6.02,.97],[.10,1]],
        [[4.91,.63],[5.06,.75],[5.18,.87],[5.31,.98]],
      ],.049,.025,{start:.70,taper:.58});
      bang([[-.169,.864,.037],[-.094,.815,.036],[.002,.761,.015],[.116,.763,.001]],.044,.021);
      bang([[-.075,.868,.036],[.022,.828,.039],[.136,.782,.032],[.227,.755,.014]],.042,.019);
      break;
    }
    case 'noa': {
      makeBun('Coiled nape knot',[.012,.763,-.350],[.178,.158,.151],2,9,.18);
      makeBun('Knot overlap',[-.054,.806,-.398],[.102,.105,.103],3,6,-.20);
      hairSweep([[[.53,.83],[.61,.63],[1.00,.52],[2.11,.72],[2.83,.81]],[[6.18,1],[5.89,.75],[5.27,.52],[4.35,.61],[3.64,.77]],[[5.75,.88],[5.40,.78],[4.87,.69],[3.92,.73],[3.41,.78]]],.054,.019,{start:.23,facing:[0,1,0]});
      bang([[.142,.850,.042],[.014,.822,.028],[-.137,.787,.015],[-.220,.715,.004]],.055,.017);
      const frame = material(0x4c3240,.31,.46);
      for (const side of [-1,1]) {
        const outline = Array.from({length:42},(_,i) => {
          const a = TAU*i/42, c = cos(a), s = sin(a);
          const x = side * (.147 + Math.sign(c)*pow(abs(c),.79)*.112);
          const y = .555 + Math.sign(s)*pow(abs(s),.78)*.079 + .009*c;
          return [x,y,.346 - .115 * (abs(x) / .27)**2];
        });
        detailTube('Fine enamel glasses frame',outline,.0063,frame,true);
        detailTube('Temple arm',[[side*.263,.579,.238],[side*.293,.582,.134],[side*.329,.575,-.017],[side*.328,.535,-.073]],.0056,frame);
      }
      detailTube('Eyeglass bridge',[[-.036,.598,.347],[0,.614,.351],[.036,.598,.347]],.0056,frame);
      break;
    }
    case 'isaac': {
      hairSweep([
        [[.14,.85],[6.03,.57],[5.38,.50],[4.80,.61],[4.30,.71]],
        [[.40,.80],[.06,.48],[5.67,.36],[4.97,.45],[4.39,.60]],
        [[.82,.67],[.25,.43],[5.94,.28],[5.36,.33],[4.75,.54]],
        [[1.37,.95],[1.55,.84],[1.83,.72],[2.56,.67]],
        [[5.03,.98],[4.65,.90],[4.39,.82],[3.83,.79]],
      ],.052,.021,{facing:[0,1,.4]});
      sheet('Sculpted silver beard',54,22,hairMat,(s,v) => {
        const u = 2*s-1, a = u * 1.28;
        const upper = .198 + .260 * pow(abs(u),2.68);
        const lower = .016 + .135 * pow(abs(u),2.4);
        const y = mix(lower,upper,v), p = around(y,a);
        const border = min(1,(1-abs(u))*12,(1-v)*10) * ease(clamp(v*10));
        const grain = .57*sin(s*170 + v*7) + .28*cos(s*259 - v*17) + .15*sin(s*499 + v*26);
        const volume = border * (.015 + .018*bell(u/.55) + .006*grain);
        p[0] += sin(a)*volume; p[2] += cos(a)*volume;
        const beard = tinted(hairShade,hairLight,.36+.21*v+.14*grain);
        return [...p,tinted(skin,beard,.24+.76*border)];
      });
      for (const side of [-1,1]) {
        sheet('Moustache',25,7,hairMat,(s,t) => {
          const r = side === 1 ? s : 1-s;
          const x = side * (.007 + r*.118), fade = pow(max(0,sin(PI*r)),.55);
          const y = .284 - .032*r*r + (t-.5)*.034*fade;
          const grain = .20 * sin(r*137 + t*4);
          return [x,y,front(x,y) + fade * (.005 + .023*sin(PI*t)),tinted(hairShade,hairLight,.50+grain+.17*t)];
        });
      }
      break;
    }
    case 'kai': {
      const paths = [
        [[-.190,.861,.041],[-.159,.815,.029],[-.217,.750,.007]],
        [[-.135,.880,.053],[-.097,.818,.043],[-.132,.733,.009]],
        [[-.069,.890,.050],[-.027,.834,.042],[-.014,.739,.006]],
        [[.005,.899,.049],[.060,.836,.052],[.099,.776,.009]],
        [[.079,.894,.050],[.141,.834,.052],[.207,.771,.008]],
        [[.157,.880,.061],[.219,.808,.041],[.270,.790,.005]],
      ];
      paths.forEach((p,i) => bang(p,.047 + (i%2)*.014,.025,i%3===2 ? tinted(hair,hairLight,.22) : hair,{start:.75,taper:.52}));
      break;
    }
    case 'sana': {
      hairSweep([
        [[.08,.89],[.43,.72],[.82,.61],[1.49,.68],[2.31,.71]],
        [[.33,.91],[.67,.79],[1.05,.73],[1.69,.75],[2.37,.78]],
        [[6.14,.89],[5.91,.70],[5.37,.57],[4.42,.67],[3.88,.72]],
        [[5.96,.90],[5.63,.81],[5.03,.71],[4.27,.75],[3.74,.77]],
      ],.051,.024,{facing:[0,1,.5],start:.45});
      const braid = new T.CatmullRomCurve3([
        new T.Vector3(.239,.687,-.258),new T.Vector3(.311,.498,-.263),new T.Vector3(.366,.280,-.190),
        new T.Vector3(.416,.068,-.114),new T.Vector3(.403,-.167,-.054),new T.Vector3(.444,-.443,.040),
      ]);
      for (let k = 0; k < 3; ++k) {
        const p = Array.from({length:75},(_,i) => {
          const u = i/74, c = braid.getPoint(u), a = TAU*(k/3 + u*4.15);
          const r = (.044 - .022*u) * sin(PI * (.13 + .87*u)) ** .35;
          return [c.x + r*cos(a),c.y,c.z + r*sin(a)];
        });
        lock('Interwoven braid lobe',p,.051,.038,tinted(hair,hairLight,.08 + k*.10),{taper:.40,start:.93,sections:148,hoops:10});
      }
      const tie = makeBun('Brass braid cuff',[.439,-.409,.020],[.029,.018,.030],2,6,.22);
      tie.material = material(0xc99354,.40,.68);
      lock('Braided tail',[[.437,-.404,.019],[.448,-.467,.034],[.472,-.525,.032]],.032,.026,hair,{start:.83});
      bang([[-.045,.880,.041],[-.162,.831,.061],[-.249,.767,.029],[-.306,.669,.005]],.047,.025);
      break;
    }
    case 'jo': {
      for (let i = 0; i < 34; ++i) {
        const u = (i+.5)/34;
        const a = i*2.3999632297, t = .92*sqrt(u);
        const [x,y,z] = scalpSample(a,t);
        const jitter = sin(i*34.712);
        const r = .059 + .016*(1-u) + .011*jitter;
        makeBun('Tight textured curl',[x + .009*cos(a*3),y + .023 + .010*jitter,z],[r,r*(.72+.12*jitter),r*.96],i,6,sin(i*.73)*.27);
      }
      break;
    }
    case 'yui': {
      const paths = [
        [[-.193,.893,.053],[-.243,.812,.074],[-.292,.711,.058],[-.315,.556,.007]],
        [[-.100,.927,.068],[-.153,.836,.087],[-.204,.756,.068],[-.232,.690,.007]],
        [[-.060,.935,.064],[-.080,.838,.079],[-.109,.749,.065],[-.149,.662,.005]],
        [[.009,.940,.062],[.020,.831,.084],[.029,.742,.059],[-.005,.668,.006]],
        [[.079,.927,.063],[.135,.828,.084],[.166,.766,.059],[.167,.684,.007]],
        [[.123,.909,.061],[.199,.818,.083],[.252,.742,.063],[.283,.644,.011]],
      ];
      paths.forEach((p,i) => bang(p,.071 + (i%3)*.008,.032,i%3 === 1 ? tinted(hair,hairLight,.20) : hair,{start:.73}));
      for (const side of [-1,1]) {
        lock('Bob face frame',[[side*.252,.858,.191],[side*.326,.723,.199],[side*.375,.528,.156],[side*.351,.342,.144],[side*.276,.233,.160]],.102,.055,hair,{start:.68,taper:.42});
      }
      const star = new T.Shape();
      for (let i=0;i<10;++i) {
        const a=PI/2+i*PI/5, r=i%2 ? .030 : .065;
        if (i === 0) star.moveTo(cos(a)*r,sin(a)*r); else star.lineTo(cos(a)*r,sin(a)*r);
      }
      star.closePath();
      const clip = new T.Mesh(new T.ExtrudeGeometry(star,{depth:.012,bevelEnabled:true,bevelThickness:.003,bevelSize:.003,bevelSegments:1,steps:1}),material(0xffdb87,.37,.36));
      clip.name = 'Gold star barrette';
      clip.position.set(.245,.747,.328);
      clip.rotation.set(.08,.40,-.23);
      root.add(clip);
      break;
    }
    case 'mio': {
      bang([[.171,.877,.073],[.050,.850,.090],[-.116,.783,.100],[-.252,.675,.062],[-.302,.566,.017]],.122,.048,tinted(hair,hairLight,.14),{start:.70,taper:.49});
      bang([[.161,.907,.083],[.028,.874,.112],[-.128,.811,.119],[-.261,.722,.066],[-.319,.613,.018]],.081,.030,hair,{start:.62});
      bang([[.114,.903,.061],[.181,.834,.092],[.221,.754,.071],[.233,.671,.010]],.092,.036,hair,{start:.80});
      for (const side of [-1,1]) {
        const long = side === -1 ? .10 : -.10;
        lock('Long side layers',[[side*.248,.887,.072],[side*.343,.681,.129],[side*.379,.447,.122],[side*.358,.199,.130],[side*.380,.021+long,.104],[side*.320,-.273+long,.084]],.118,.062,hair,{taper:.38,start:.68});
        lock('Long rear layers',[[side*.193,.846,-.237],[side*.293,.612,-.281],[side*.314,.354,-.260],[side*.304,.086,-.230],[side*.307,-.158,-.184],[side*.248,-.377+long,-.133]],.127,.068,tinted(hair,hairLight,.11),{taper:.39,start:.88,facing:[0,0,-1]});
      }
      const ribbon = makeColor(0xa53b63), oxblood = makeColor(0x74304b);
      for (const side of [-1,1]) {
        lock('Folded ribbon loop',[[.312,.724,.207],[.312+side*.091,.773,.236],[.312+side*.093,.696,.245],[.312+side*.017,.704,.241]],.046,.022,ribbon,{start:.68,taper:.34});
        lock('Ribbon tail',[[.314,.707,.235],[.314+side*.037,.650,.238],[.314+side*.067,.569,.230]],.027,.011,oxblood,{start:.85,taper:.25});
      }
      const knot = new T.Mesh(new T.SphereGeometry(.029,16,10),material(0xd15d7e,.62));
      knot.position.set(.313,.720,.259);
      knot.scale.set(.82,1,.58);
      root.add(knot);
      break;
    }
    case 'ruru': {
      for (const side of [-1,1]) {
        makeBun('Round twin bun',[side*.396,.878,-.093],[.177,.176,.158],side,7,side*.27);
        lock('Bun wrap',[[side*.272,.819,-.029],[side*.354,.926,.044],[side*.459,.954,.011],[side*.504,.878,-.030]],.045,.035,tinted(hair,hairLight,.19),{start:.76,taper:.36});
        bang([[side*.163,.928,.070],[side*.233,.850,.091],[side*.327,.754,.072],[side*.367,.634,.019]],.106,.045,hair,{start:.68,taper:.45});
        bang([[side*.052,.946,.063],[side*.088,.860,.089],[side*.130,.765,.062],[side*.122,.691,.004]],.098,.036,tinted(hair,hairLight,.15),{start:.74});
      }
      bang([[.007,.938,.073],[-.053,.848,.102],[-.047,.768,.065],[.010,.684,.006]],.088,.037);
      break;
    }
    case 'lumi': {
      const wave = tinted(hair,hairLight,.21);
      for (const side of [-1,1]) {
        lock('Wavy twin tail',[[side*.411,.741,-.125],[side*.511,.622,-.178],[side*.528,.447,-.158],[side*.476,.266,-.120],[side*.548,.087,-.097],[side*.551,-.099,-.020],[side*.470,-.324,-.001]],.143,.089,hair,{start:.64,taper:.41});
        lock('Twin tail front wave',[[side*.406,.714,-.082],[side*.505,.565,-.057],[side*.486,.411,-.010],[side*.448,.269,.020],[side*.493,.110,.044],[side*.466,-.050,.088],[side*.404,-.171,.094]],.093,.056,wave,{start:.62,taper:.46});
        bang([[side*.111,.950,.072],[side*.200,.862,.088],[side*.305,.777,.065],[side*.386,.648,.049],[side*.409,.559,.008]],.110,.035,hair,{start:.71});
      }
      bang([[-.052,.953,.074],[-.091,.866,.102],[-.068,.782,.081],[.004,.715,.027],[.063,.708,.005]],.105,.039,wave,{start:.73});
      bang([[.049,.945,.068],[.067,.865,.096],[.136,.794,.088],[.174,.730,.010]],.086,.036,hair,{start:.75});
      break;
    }
  }

  const blinkOffset = (Object.keys(DESIGN).indexOf(id) + 1) * .311;
  let lastBlink = 0;
  function pose(time) {
    const elapsed = (time + blinkOffset) % 5.47;
    const blink = elapsed >= 0 && elapsed < .18 ? sin(PI * elapsed / .18) ** 1.35 : 0;
    if (blink === lastBlink) return;
    lastBlink = blink;
    for (const {pos,base,shut} of blinking) {
      const arr = pos.array;
      for (let i = 0; i < pos.count; ++i) {
        arr[3*i+1] = mix(base[3*i+1],shut[2*i],blink);
        arr[3*i+2] = mix(base[3*i+2],shut[2*i+1],blink);
      }
      pos.needsUpdate = true;
    }
  }
  return {root,pose};
}
