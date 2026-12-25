(() => {
'use strict';
if (!window.THREE) return;
const T = THREE;
const MOBILE = matchMedia('(pointer: coarse)').matches;
const { lerp, clamp } = T.MathUtils;

/* ========== Helpers ========== */
function rng(s) {                       // seeded random, so bud and bloom shapes match vertex for vertex
  return () => {
    s = s + 0x6D2B79F5 | 0;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const rand = rng(11);
const R = (a, b, r = rand) => a + r() * (b - a);
const col = h => new T.Color(h).convertSRGBToLinear();
const I = new T.Matrix4();

/* ========== Procedural surface textures (shader noise, no image files) ========== */
const NOISE = `uniform float uT; varying vec3 vO;
float hh(vec3 p){ return fract(sin(dot(p, vec3(12.99,78.23,37.72))) * 43758.5); }
float vn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(mix(hh(i), hh(i+vec3(1,0,0)), f.x), mix(hh(i+vec3(0,1,0)), hh(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hh(i+vec3(0,0,1)), hh(i+vec3(1,0,1)), f.x), mix(hh(i+vec3(0,1,1)), hh(i+vec3(1,1,1)), f.x), f.y), f.z); }
`;
function textured(mat, code, after = '') {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uT = wind.uT;
    sh.vertexShader = 'varying vec3 vO;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vO = position;');
    sh.fragmentShader = NOISE + sh.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + code)
      .replace('#include <fog_fragment>', after + '\n#include <fog_fragment>');
  };
  mat.customProgramCacheKey = () => code + after;
  return mat;
}
const SURF = {
  snow: 'diffuseColor.rgb *= .84 + .15*vn(vO*1.3) + .1*vn(vO*6.) + .12*vn(vO*26.);',
  glint: `{ vec3 q = floor(vO*30.); float g = step(.98, hh(q)) * pow(.5 + .5*sin(uT*2. + hh(q+3.)*60.), 6.);
    gl_FragColor.rgb += g * .7 * (1. - smoothstep(7., 17., distance(cameraPosition, vO))); }`,
  mound: 'diffuseColor.rgb *= .88 + .1*vn(vO*4.) + .12*vn(vO*17.);',
  pine: `diffuseColor.rgb *= .7 + .6*vn(vO*vec3(75.,26.,75.));
    if (length(vO.xz) < .056 && vO.y < .22) diffuseColor.rgb *= .4 + 1.2*vn(vO*vec3(130.,13.,130.));
    else diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.87,.86,.94), smoothstep(.66,.8, vn(vO*17.) + .25*vn(vO*55.)));`,
  petal: `diffuseColor.rgb *= (.88 + .2*vn(vO*24.)) * (.94 + .1*vn(vO*vec3(95.,14.,95.)));
    diffuseColor.rgb *= mix(vec3(1.), vec3(1.07,.92,1.), vn(vO*7.));`,
  rock: `diffuseColor.rgb *= .6 + .5*vn(vO*5.) + .35*vn(vO*19.);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.82,.86,1.), smoothstep(.62,.8, vn(vO*13.)));`,
  siding: 'diffuseColor.rgb *= (.88 + .2*vn(vO*vec3(5.,40.,5.))) * (1. - .22*step(.86, fract(vO.y*6.)));',
  shingle: `{ float r = vO.x*6.; diffuseColor.rgb *= (.65 + .5*fract(r)) * (.85 + .3*vn(vO*20.))
    * (1. - .3*step(.9, fract(vO.z*5. + .5*step(.5, fract(r*.5))))); }`,
  brick: `{ float r = vO.y*11.; diffuseColor.rgb *= (.8 + .4*vn(vO*18.))
    * (1. - .4*max(step(.82, fract(r)), step(.9, fract((vO.x+vO.z)*6. + .5*step(.5, fract(r*.5)))))); }`
};
const moundMat = textured(new T.MeshLambertMaterial({ color: col('#f3edf9') }), SURF.mound);
const at = (x, y, z, yaw = 0, tilt = 0, s = 1) => new T.Matrix4().compose(
  new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(tilt, yaw, 0, 'YXZ')), new T.Vector3(s, s, s));

/* Geometry builder: every petal, leaf, stem and centre is a parametric grid with vertex colours. */
function builder() {
  const P = [], C = [], X = [], p = new T.Vector3();
  return {
    grid(U, V, m, fn) {
      const o = P.length / 3;
      for (let j = 0; j <= V; j++) for (let i = 0; i <= U; i++) {
        const c = fn(i / U, j / V, p); p.applyMatrix4(m);
        P.push(p.x, p.y, p.z); C.push(c.r, c.g, c.b);
      }
      for (let j = 0; j < V; j++) for (let i = 0; i < U; i++) {
        const a = o + j * (U + 1) + i, d = a + U + 1;
        X.push(a, a + 1, d, a + 1, d + 1, d);
      }
    },
    geo() {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(P, 3));
      g.setAttribute('color', new T.Float32BufferAttribute(C, 3));
      g.setIndex(X); g.computeVertexNormals(); return g;
    }
  };
}

/* One petal or leaf. curl bends the tip inward, cup folds the sides inward. */
function petal(b, m, len, wid, o, c0, c1) {
  const { curl = 0, cup = .3, point = false, notch = 0, ruf = 0, ph = 0 } = o, c = new T.Color();
  b.grid(4, 5, m, (u, v, p) => {
    const t = u * 2 - 1;
    const hw = point ? Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(v, .8))), .8)
                     : Math.pow(v, .45) * Math.sqrt(1 - .7 * v * v * v * v) / .8;
    let y = len * v;
    if (!point) y *= 1 - .22 * t * t * v * v * v;              // rounded rim
    y += notch * len * Math.pow(v, 6) * Math.cos(t * 9);
    p.set(t * hw * wid * .5, y,
      -curl * len * v * v - cup * wid * t * t * .5 + ruf * len * v * v * v * Math.sin(t * 6 + ph));
    return c.copy(c0).lerp(c1, v).multiplyScalar(1 - .1 * Math.abs(Math.sin(t * 7 + ph)) * v);
  });
}
function dome(b, m, rx, ry, color, full) {
  b.grid(10, 6, m, (u, v, p) => {
    const a = u * Math.PI * 2, th = v * Math.PI * (full ? 1 : .55);
    const bump = 1 + .12 * Math.sin(u * 63) * Math.sin(v * 31);
    p.set(Math.cos(a) * Math.sin(th) * rx * bump, Math.cos(th) * ry * bump, Math.sin(a) * Math.sin(th) * rx * bump);
    return color;
  });
}

/* ========== Flower species ========== */
// Pairs are [outer petal, inner petal]; tilt is the angle away from the flower's upright axis.
const SPECIES = [
  { // peony
    n: 64, spiral: true, r: [.12, .01], len: [.27, .12], wid: [.24, .15], tilt: [1.3, .1], curl: [.1, .75], cup: [.35, .7],
    rise: .09, ruf: .12, H: .65, bud: .2, hit: .34, pal: [['#c22e68', '#ffc6da'], ['#dc5586', '#ffe3ec'], ['#ad2059', '#f590b6']] },
  { // rose
    n: 32, spiral: true, r: [.07, .005], len: [.22, .15], wid: [.23, .16], tilt: [1.1, .04], curl: [-.3, .3], cup: [.45, 1.35],
    rise: .05, H: .85, bud: .25, hit: .27, pal: [['#75061f', '#e0334f'], ['#c93f68', '#ffb8c6'], ['#e07d12', '#ffdf85'], ['#e2c8bb', '#fffaf3']] },
  { // tulip
    n: 6, r: [.05, .045], len: [.32, .31], wid: [.23, .2], tilt: [.36, .22], curl: [.1, .14], cup: [.85, .85],
    rise: 0, H: .68, bud: .2, hit: .2, pal: [['#ffb703', '#e0232b'], ['#5f1ba6', '#c985ff'], ['#ff4f22', '#ffd45c'], ['#c9155f', '#ff9ccb']] },
  { // daisy
    n: 26, r: [.05, .05], len: [.21, .19], wid: [.064, .058], tilt: [1.52, 1.35], curl: [-.05, .04], cup: [.2, .2],
    rise: .008, H: .52, bud: 0, eye: .065, hit: .22, pal: [['#dfe2c8', '#ffffff']] },
  { // cosmos
    n: 8, r: [.03, .03], len: [.24, .23], wid: [.19, .17], tilt: [1.32, 1.22], curl: [-.08, 0], cup: [.3, .3],
    rise: .006, notch: .06, H: 1, bud: .2, eye: .038, hit: .23, pal: [['#841a75', '#e08bd9'], ['#c92c70', '#ffb9d6'], ['#5f2c9e', '#c9a5f5']] },
  { H: .7, bud: 0, hit: .22, pal: [['#f4f1e6', '#ffffff']] }   // baby's breath
];
const STEM = col('#4f7a35'), LEAF_D = col('#2c5a2a'), LEAF_L = col('#77a84c'), EYE = col('#f2b51c');

function buildFlower(s, variant, open) {
  const r = rng(100 + s * 31 + variant * 7), b = builder(), S = SPECIES[s];
  const H = S.H * R(.85, 1.18, r), bend = R(-.13, .13, r), rad = s === 2 ? .018 : .011;
  b.grid(5, 7, I, (u, v, p) => {
    p.set(bend * v * v + Math.cos(u * 6.283) * rad, v * H, Math.sin(u * 6.283) * rad); return STEM;
  });
  const leaves = s === 2 ? 3 : s === 5 ? 2 : 5;
  for (let i = 0; i < leaves; i++) {
    const k = s === 2 ? .03 : R(.12, .65, r), yaw = i * 2.4 + R(-.4, .4, r), long = s === 2;
    petal(b, at(bend * k * k, k * H, 0, yaw, long ? R(.2, .5, r) : R(.8, 1.35, r)),
      long ? R(.4, .55, r) : R(.17, .28, r), long ? .09 : s === 4 ? .025 : .11,
      { point: true, cup: .7, curl: long ? -.15 : -.25 }, LEAF_D, LEAF_L);
  }
  const head = new T.Matrix4().makeRotationZ(-bend * 1.4).setPosition(bend, H, 0);
  const place = m => head.clone().multiply(m);
  const [c0, c1] = S.pal[variant % S.pal.length].map(col);

  if (s === 5) {                                  // airy sprays of tiny blossoms on fine twigs
    const twig = col('#7c9a5c');
    for (let i = 0; i < 30; i++) {
      const x = R(-.24, .24, r), y = R(-.08, .24, r), z = R(-.24, .24, r);
      b.grid(2, 2, I, (u, v, p) => {
        p.set(lerp(bend * .3, bend + x, v) + (u - .5) * .006, lerp(H * .55, H + y, v), z * v); return twig;
      });
      dome(b, at(bend + x, H + y, z), .023, .018, i % 4 ? c1 : c0, true);
    }
  } else {
    const n = S.n;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), k = S.spiral ? Math.pow(t, .85) : i % 2;
      const q = key => lerp(S[key][0], S[key][1], k);
      // draw every random number first so bud and bloom stay in step
      const ja = R(-.13, .13, r), jt = R(-.09, .09, r), jl = R(.9, 1.1, r), ph = R(0, 6, r);
      const a = (S.spiral ? i * 2.39996 : i / n * 6.283) + ja;
      const tilt = open ? q('tilt') + jt : q('tilt') * .1 + .05;
      const radius = q('r') * (open ? 1 : .5), len = q('len') * jl * (open ? 1 : .74);
      const tip = c1.clone().lerp(c0, S.spiral ? t * .55 : 0);
      petal(b, place(at(Math.sin(a) * radius, S.rise * k, Math.cos(a) * radius, a, tilt)), len, q('wid') * (open ? 1 : .85), {
        curl: open ? q('curl') : .22, cup: open ? q('cup') : Math.max(q('cup'), .9),
        ruf: open ? S.ruf : 0, notch: S.notch, ph
      }, c0, tip);
    }
    for (let i = 0; i < 5; i++) {                  // sepals
      const a = i * 1.2566;
      petal(b, place(at(Math.sin(a) * .02, -.01, Math.cos(a) * .02, a, open ? 2 : .38)), .14, .065,
        { point: true, cup: .8 }, LEAF_D, LEAF_L);
    }
    if (S.eye) dome(b, place(at(0, .012, 0, 0, 0, open ? 1 : .4)), S.eye, S.eye * .65, EYE);
  }
  return { geo: b.geo(), H, bend };
}

/* ========== Scene, camera, light ========== */
const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, MOBILE ? 1.1 : 1.8));
renderer.outputEncoding = T.sRGBEncoding;
renderer.shadowMap.enabled = !MOBILE;
renderer.shadowMap.type = T.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new T.Scene();
scene.fog = new T.Fog(0xf0b8d0, 12, 58);
const camera = new T.PerspectiveCamera(50, 1, .1, 120);
const hemi = new T.HemisphereLight(0xffd9ea, 0xd9b8c8, .7);
scene.add(hemi);
const sun = new T.DirectionalLight(0xffc4b0, .65);
sun.position.set(-7, 8, 3); sun.castShadow = !MOBILE;
sun.shadow.mapSize.setScalar(MOBILE ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 });
sun.shadow.bias = -.0005; sun.shadow.normalBias = .02;
scene.add(sun);

const sky = { uN: { value: 0 }, uT: { value: 0 }, uA: { value: 0 } };
scene.add(new T.Mesh(new T.SphereGeometry(80, MOBILE ? 20 : 32, MOBILE ? 14 : 20), new T.ShaderMaterial({
  side: T.BackSide, depthWrite: false, uniforms: sky,
  vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
  fragmentShader: `varying vec3 d; uniform float uN, uT, uA;
  void main(){ vec3 n = normalize(d); float h = smoothstep(0., .32, n.y);
    vec3 c = mix(mix(vec3(.98,.76,.80), vec3(.70,.50,.82), h), mix(vec3(.30,.12,.38), vec3(.07,.03,.18), h), uN);
    vec3 cell = floor(n * 170.); float r = fract(sin(dot(cell, vec3(12.9,78.2,37.7))) * 43758.5);
    float star = step(.9935, r) * smoothstep(.5, .1, length(fract(n * 190.) - .5) - .2);
    c += star * (.12 + uN * .9) * (.55 + .45 * sin(uT * 1.7 + r * 900.)) * step(.02, n.y);
    // Broad, luminous aurora ribbons with flowing vertical curtains.
    // The effect spans the visible sky instead of being restricted to one viewing direction.
    float drift = uT * .10;
    float waveA = sin(n.x * 3.8 + drift) * .055 + sin(n.x * 8.5 - drift * 1.7) * .025;
    float waveB = sin(n.x * 2.7 - drift * 1.25 + 1.8) * .07 + sin(n.x * 12.0 + drift) * .018;
    float waveC = sin(n.x * 4.6 + drift * .7 + 2.4) * .045;
    float bandA = exp(-pow((n.y - (.20 + waveA)) * 10.5, 2.0));
    float bandB = exp(-pow((n.y - (.34 + waveB)) * 13.0, 2.0));
    float bandC = exp(-pow((n.y - (.46 + waveC)) * 17.0, 2.0));
    float curtainWave = sin(n.x * 25.0 + sin(n.x * 5.5 + drift * 2.0) * 3.5 - uT * .22);
    float curtainFine = sin(n.x * 53.0 - uT * .31 + sin(n.x * 9.0) * 2.0);
    float curtains = .62 + .24 * curtainWave + .14 * curtainFine;
    curtains = .28 + .72 * pow(max(curtains, 0.0), 1.7);
    float verticalGlow = .72 + .28 * sin(n.y * 42.0 + n.x * 8.0 - uT * .25);
    float aurora = (bandA * .9 + bandB * .82 + bandC * .48) * curtains * verticalGlow;
    aurora *= smoothstep(.035, .13, n.y) * (1.0 - smoothstep(.62, .82, n.y));
    vec3 auroraColor = mix(vec3(.12,1.0,.68), vec3(.64,.36,1.0), .5 + .5 * sin(n.x * 2.8 + uT * .055));
    auroraColor = mix(auroraColor, vec3(.34,.72,1.0), .5 + .5 * sin(n.x * 5.2 - uT * .065 + 1.0));
    float auroraPower = uN * 1.65 + uA * .42;
    c += auroraColor * aurora * auroraPower;
    // Soft colored bloom beneath the curtains makes the sky feel layered and alive.
    float haze = exp(-pow((n.y - .12) * 7.0, 2.0));
    c += mix(vec3(.20,.48,.40), vec3(.34,.16,.48), .5 + .5 * sin(n.x * 2.0 + uT * .04)) * haze * uN * .34;
    float m = dot(n, normalize(vec3(-.32,.17,-1.)));
    float crater = 1. - .12 * step(.55, fract(sin(dot(floor(n * 260.), vec3(3.1,7.7,5.3))) * 91.7));
    c = mix(c, vec3(1.,.96,.9) * crater, smoothstep(.99945, .9996, m));
    c += vec3(1.,.8,.85) * pow(max(m, 0.), 300.) * .3;
    gl_FragColor = vec4(c, 1.); }`
})));

/* ========== Snowfield, rolling hills and winding path ========== */
const pathX = z => .7 * Math.sin(z * .45 + .6);
const FLATS = [[0, -12.5, 4.6, .1], [4.6, -8.2, 1.8, -.02], [-5.8, -4.6, 1.6, -.02], [-5.35, -18, 2.6, .6], [5.45, -18, 2.6, .6]];   // [x, z, radius, height]
const onFlat = (x, z) => FLATS.some(f => Math.hypot(x - f[0], z - f[1]) < f[2] * .85);
let homes;
const bases = [], glows = [];                                   // snow drifts and window halos
const ground = (x, z) => {
  let y = hills(x, z);
  for (const [fx, fz, r, h] of FLATS) y = lerp(y, h, clamp((r + 1 - Math.hypot(x - fx, z - fz)), 0, 1));
  return y;
};
const hills = (x, z) => {
  const d = Math.hypot(x, z), far = clamp((d - 11) / 8, 0, 1);
  return .16 * Math.sin(x * .7) * Math.cos(z * .5) + .08 * Math.sin(x * 1.7 + z * 1.1)
    + Math.pow(clamp(d - 11, 0, 13), 1.3) * .09 + .8 * Math.sin(x * .22) * Math.sin(z * .19) * far;
};
const BENCHES = [[-2.1, .9], [2.3, -3.4], [-2.4, -7.6], [3.9, 2.7]];
const SHRUBS = [[-1.5, 4.1], [1.7, 3.3], [-1.6, -1.3], [1.6, -.4], [-2, -5.6], [1.2, -5.3], [-3.9, -9.6], [3.8, -10.6], [-4.2, -12.8], [4.1, -13.4], [-4.3, 2.8], [5.2, -1.2]];
BENCHES.forEach(([x, z]) => FLATS.push([x, z, 1, hills(x, z)]));
SHRUBS.forEach(([x, z]) => FLATS.push([x, z, .5, hills(x, z)]));

(() => {
  const g = new T.PlaneGeometry(130, 130, MOBILE ? 110 : 200, MOBILE ? 110 : 200).rotateX(-Math.PI / 2), p = g.attributes.position, c = [];
  const snow = col('#eee4ee'), shade = col('#d9c6de'), path = col('#cdaeb9');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    p.setY(i, ground(x, z));
    const k = snow.clone().lerp(shade, .5 + .5 * Math.sin(x * 1.3) * Math.sin(z * 1.1));
    const onPath = z > -10.5 ? clamp((.75 - Math.abs(x - pathX(z))) * 2.5, 0, 1) : 0;
    k.lerp(path, onPath * (.75 + .25 * Math.sin(x * 11) * Math.sin(z * 9)));
    c.push(k.r, k.g, k.b);
  }
  g.setAttribute('color', new T.Float32BufferAttribute(c, 3));
  g.computeVertexNormals();
  const m = new T.Mesh(g, textured(new T.MeshLambertMaterial({ vertexColors: true }), SURF.snow, SURF.glint));
  m.receiveShadow = true; scene.add(m);
})();

/* ========== Wind shared by grass and foliage ========== */
const wind = { uT: { value: 0 }, uG: { value: new T.Vector3() }, uD: { value: new T.Vector2(1, 0) }, uS: { value: 0 } };
function windy(mat, weight, amp) {
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, wind);
    sh.vertexShader = 'uniform float uT; uniform vec3 uG; uniform vec2 uD; uniform float uS;\n' + sh.vertexShader.replace(
      '#include <begin_vertex>', `#include <begin_vertex>
      vec3 ip = instanceMatrix[3].xyz;
      float w = ${weight};
      float sw = sin(uT*1.7 + ip.x*.9 + ip.z*.7 + position.x*3.);
      float g = uG.z * max(0., 1. - distance(ip.xz, uG.xy) / 1.8);
      transformed.xz += (vec2(sw, sw*.5) * ${amp} * (1. + uS*3.) + uD * g * .35) * w;`);
  };
  mat.customProgramCacheKey = () => weight + amp;
  return mat;
}
function instances(geo, mat, count, place) {
  const mesh = new T.InstancedMesh(geo, mat, count), d = new T.Object3D(), c = new T.Color();
  for (let i = 0; i < (MOBILE ? Math.ceil(count * .8) : count); i++) {
    c.setRGB(1, 1, 1); place(d, c, i); d.updateMatrix();
    mesh.setMatrixAt(i, d.matrix); mesh.setColorAt(i, c);
  }
  scene.add(mesh); return mesh;
}

/* Grass tufts */
(() => {
  const b = builder(), dark = col('#6f8f80'), tip = col('#f6f2ff'), c = new T.Color();
  for (let i = 0; i < 7; i++) {
    const h = R(.16, .36), lean = R(.04, .14);
    b.grid(1, 3, at(R(-.09, .09), 0, R(-.09, .09), R(0, 6.3)), (u, v, p) => {
      p.set((u - .5) * .026 * (1 - v * .9), v * h, v * v * lean); return c.copy(dark).lerp(tip, v);
    });
  }
  const mat = windy(new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }), 'position.y*position.y*8.', '.09');
  instances(b.geo(), mat, MOBILE ? 620 : 1600, d => {
    let x, z;
    do { x = R(-10, 10); z = R(-11, 7); } while (Math.abs(x - pathX(z)) < .6 || onFlat(x, z));
    d.position.set(x, ground(x, z) - .01, z); d.scale.setScalar(R(.6, 1.35));
  }).receiveShadow = true;
})();

/* Snow-laden bushes */
(() => {
  const b = builder(), a = col('#46705f'), l = col('#f3f1ff');
  for (let i = 0; i < 70; i++) {
    const v = new T.Vector3(R(-1, 1), R(-1, 1), R(-1, 1)).clampLength(0, 1);
    petal(b, at(v.x, v.y, v.z, R(0, 6.3), R(-1.5, 1.5)), R(.28, .45), .24, { point: true, cup: .4 }, a, l);
  }
  const mat = windy(new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }), '1.', '.025');
  instances(b.geo(), mat, MOBILE ? 60 : 80, d => {
    let a, r, x, z;
    do { a = R(0, 6.283); r = R(7, 12); x = Math.cos(a) * r; z = Math.sin(a) * r; } while (z > 3 && Math.abs(x) < 3 || onFlat(x, z));
    const k = R(.25, .65);
    d.position.set(x, ground(x, z) + k * .4, z); d.scale.set(k, k * .75, k); d.rotation.set(0, R(0, 6.3), 0);
  });
})();

/* ========== Pines, rocks, mountains and village ========== */
function pineGeo(U) {
  const b = builder(), c = new T.Color(), dark = col('#163d36'), green = col('#3d735c'), snow = col('#f7f3ff');
  b.grid(8, 1, I, (u, v, p) => { p.set(Math.cos(u * 6.283) * .05, v * .35, Math.sin(u * 6.283) * .05); return col('#5d3f37'); });
  for (let k = 0; k < 7; k++) b.grid(U, 3, I, (u, v, p) => {
    const a = u * 6.283, j = Math.sin(a * 9 + k * 2), r = v * .4 * (1 - k / 8.2) * (1 + .16 * j * v);
    p.set(Math.cos(a) * r, .2 + k * .118 + .17 - v * .2 + .025 * j * v, Math.sin(a) * r);
    const n = Math.sin(a * 13 + k) * .5 + Math.sin(a * 5 - k * 3) * .5;
    return c.copy(dark).lerp(green, v).lerp(snow, clamp((v - .6) * 3 + n * .8, 0, 1));
  });
  return b.geo();
}
const pineMat = textured(new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }), SURF.pine);
const TREES = [[-5.6, -7.4, 4.6], [-4.4, -2.8, 2.4], [5.7, -2.1, 2.6], [-9.6, -6, 3.1], [6.8, -8, 3.3], [-5.6, 4, 2]];
instances(pineGeo(MOBILE ? 12 : 14), pineMat, MOBILE ? 260 : 460, (d, c) => {
  let x, z, r;
  do { const a = R(0, 6.283); r = R(12, 34); x = Math.cos(a) * r; z = Math.sin(a) * r; }
  while (z < -12 && Math.abs(x) < 13 && r < 24 || onFlat(x, z));
  d.position.set(x, ground(x, z) - .1, z); d.scale.setScalar(R(1.5, 3.6)); bases.push([x, z, d.scale.x * .3]); d.rotation.set(0, R(0, 6.3), 0);
  c.setScalar(R(.8, 1.1));
});

(() => {   // snow-capped rocks
  const g = new T.IcosahedronGeometry(1, 2), q = g.attributes.position;
  for (let i = 0; i < q.count; i++) {
    const x = q.getX(i), y = q.getY(i), z = q.getZ(i), m = 1 + .2 * Math.sin(x * 9 + y * 5) * Math.sin(z * 8 - y * 4);
    q.setXYZ(i, x * m, y * m, z * m);
  }
  g.computeVertexNormals();
  const n = g.attributes.normal, c = [], a = col('#8d7f9c'), w = col('#fbf7ff'), k = new T.Color();
  for (let i = 0; i < n.count; i++) { k.copy(a).lerp(w, clamp(n.getY(i) * 2, 0, 1)); c.push(k.r, k.g, k.b); }
  g.setAttribute('color', new T.Float32BufferAttribute(c, 3));
  instances(g, textured(new T.MeshLambertMaterial({ vertexColors: true }), SURF.rock), 70, d => {
    let x, z; do { x = R(-9, 9); z = R(-11, 6); } while (Math.abs(x - pathX(z)) < .8 || onFlat(x, z));
    d.position.set(x, ground(x, z), z); d.scale.set(R(.08, .3), R(.06, .18), R(.08, .26)); d.rotation.set(0, R(0, 6.3), 0);
  });
})();

(() => {   // distant mountain ring
  const g = new T.ConeGeometry(1, 1, 28, 10, true).translate(0, .5, 0), p = g.attributes.position, c = [];
  const rock = col('#76609a'), snow = col('#fff4fb'), k = new T.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x);
    const m = 1 + .18 * Math.sin(a * 7 + y * 9) + .1 * Math.sin(a * 13 - y * 17);
    p.setXYZ(i, x * m, y, z * m);
    k.copy(rock).lerp(snow, clamp((y - .42 + .12 * Math.sin(a * 9)) * 4, 0, 1)); c.push(k.r, k.g, k.b);
  }
  g.setAttribute('color', new T.Float32BufferAttribute(c, 3)); g.computeVertexNormals();
  instances(g, new T.MeshLambertMaterial({ vertexColors: true }), 26, (d, c, i) => {
    const a = i / 26 * 6.283 + R(-.1, .1), r = R(41, 49);
    d.position.set(Math.cos(a) * r, -.5, Math.sin(a) * r); d.scale.set(R(7, 11), R(7, 13), R(7, 11)); d.rotation.set(0, R(0, 6), 0);
  });
})();

const windowMat = new T.MeshBasicMaterial({ color: 0xffd27a });

/* ========== Plant the flower beds ========== */
const flowerMat = new T.MeshStandardMaterial({
  vertexColors: true, side: T.DoubleSide, roughness: .68, morphTargets: true, morphNormals: true
});
textured(flowerMat, SURF.petal);
const variants = SPECIES.map((S, s) => [0, 1, 2, 3].map(v => {
  const closed = buildFlower(s, v, false), open = buildFlower(s, v, true);
  const c = closed.geo.attributes.color, n = open.geo.attributes.normal, p = open.geo.attributes.position;
  for (let i = 0; i < c.count; i++) {
    const patch = Math.sin(p.getX(i) * 31 + v) * Math.sin(p.getZ(i) * 27 + s) + Math.sin(p.getY(i) * 43);
    if (Math.abs(n.getY(i)) > .55 && patch > .45) c.setXYZ(i, lerp(c.getX(i), .93, .7), lerp(c.getY(i), .93, .7), lerp(c.getZ(i), 1, .7));
  }
  closed.geo.morphAttributes.position = [open.geo.getAttribute('position')];
  closed.geo.morphAttributes.normal = [open.geo.getAttribute('normal')];
  closed.petal = col(S.pal[v % S.pal.length][1]);
  return closed;
}));

// [species, x, z, how many]  0 peony, 1 rose, 2 tulip, 3 daisy, 4 cosmos, 5 baby's breath
const BEDS = [
  [0,-1.7,2.2,6], [1,1.9,1.8,7], [3,-3.2,1.3,12], [2,2.9,.2,11], [0,2.3,-1.7,7], [4,-2.6,-1.2,10], [1,-1.6,-3,7],
  [5,-.8,3.2,4], [2,-.8,.6,6], [4,3.8,-2.8,12], [5,-3.8,-.2,8], [5,3.5,1.7,6], [0,-4,-3.5,8], [2,-3.4,-5,13],
  [1,3,-4.6,8], [3,1.6,-4,13], [4,-1,-6,12], [0,1.8,-6.5,8], [2,4.8,-5.5,11], [3,-5,2.5,10], [4,5.2,0,10], [3,3.4,3.3,7]
];
const flowers = [];
BEDS.forEach(([s, bx, bz, count]) => {
  for (let i = 0; i < count; i++) {
    const a = R(0, 6.283), d = Math.sqrt(rand()) * (.3 + count * .06);
    const x = bx + Math.cos(a) * d, z = bz + Math.sin(a) * d * .8;
    if (Math.abs(x - pathX(z)) < .55 || onFlat(x, z) || TREES.some(q => Math.hypot(x - q[0], z - q[1]) < q[2] * .3)) continue;
    const v = variants[s][Math.floor(rand() * 4)], m = new T.Mesh(v.geo, flowerMat);
    const bud = rand() < SPECIES[s].bud || (i === 0 && SPECIES[s].bud > 0);
    m.position.set(x, ground(x, z) - .02, z);
    m.scale.setScalar(R(.78, 1.18));
    m.rotation.order = 'XZY';
    m.morphTargetInfluences[0] = bud ? 0 : 1;
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    flowers.push({ m, v, x, z, hit: SPECIES[s].hit, yaw: R(0, 6.3), ph: R(0, 6),
      cur: bud ? 0 : 1, goal: bud ? 0 : 1, bx: 0, bz: 0, vx: 0, vz: 0, rest: 0 });
  }
});

/* ========== Floating and released petals ========== */
const AMBIENT = MOBILE ? 32 : 60, TOTAL = MOBILE ? 190 : 320, petals = [];
const petalGeo = (() => { const b = builder(), w = new T.Color(1, 1, 1); petal(b, I, .1, .085, { cup: .5, curl: .3 }, w, w); return b.geo(); })();
const petalMesh = new T.InstancedMesh(petalGeo, new T.MeshLambertMaterial({ side: T.DoubleSide, emissive: 0x221014 }), TOTAL);
petalMesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
petalMesh.frustumCulled = false; scene.add(petalMesh);
const pink = col('#ffc2d6'), cream = col('#fff1e8');
function drift(p, fresh) {
  p.p.set(R(-6, 6), fresh ? R(.3, 4) : R(2.5, 4), R(-7, 4));
  p.v.set(R(.05, .25), -R(.1, .28), R(-.08, .08)); p.life = 1e9;
}
for (let i = 0; i < TOTAL; i++) {
  const p = { p: new T.Vector3(), v: new T.Vector3(), a: R(0, 6), spin: R(1, 3), life: 0 };
  if (i < AMBIENT) drift(p, true);
  petals.push(p);
  petalMesh.setColorAt(i, i % 3 ? pink : cream);
}
let nextPetal = AMBIENT;
function release(pos, color) {
  for (let i = 0; i < 16; i++) {
    const p = petals[nextPetal];
    p.p.copy(pos); p.v.set(R(-.6, .6), R(.3, 1.1), R(-.6, .6)); p.life = R(4, 6);
    petalMesh.setColorAt(nextPetal, color);
    nextPetal = nextPetal + 1 < TOTAL ? nextPetal + 1 : AMBIENT;
  }
  petalMesh.instanceColor.needsUpdate = true;
}
const dummy = new T.Object3D();
function updatePetals(dt, t) {
  petals.forEach((p, i) => {
    let s = 0;
    if (p.life > 0) {
      p.life -= dt;
      if (i >= AMBIENT) {               // burst petals slow down, then sink gently
        p.v.x *= 1 - dt; p.v.z *= 1 - dt; p.v.y = Math.max(-.3, p.v.y - dt * .9);
      }
      p.p.addScaledVector(p.v, dt);
      p.p.x += Math.sin(t * 1.3 + p.a) * dt * .25;
      s = Math.min(1, p.life);
      if (p.p.y < ground(p.p.x, p.p.z) + .03) { if (i < AMBIENT) drift(p); else p.life = Math.min(p.life, .6), p.v.set(0, 0, 0); }
    }
    dummy.position.copy(p.p);
    dummy.rotation.set(t * p.spin + p.a, p.a, Math.sin(t * p.spin) * .8);
    dummy.scale.setScalar(Math.max(0, s)); dummy.updateMatrix();
    petalMesh.setMatrixAt(i, dummy.matrix);
  });
  petalMesh.instanceMatrix.needsUpdate = true;
}

/* ========== Butterflies ========== */
function wingTexture(a, b) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  const lobe = (cx, cy, rx, ry, rot) => {
    const g = x.createLinearGradient(0, 64, 128, 64); g.addColorStop(0, '#2b1a18'); g.addColorStop(.3, a); g.addColorStop(1, b);
    x.beginPath(); x.ellipse(cx, cy, rx, ry, rot, 0, 6.283);
    x.fillStyle = g; x.fill(); x.lineWidth = 6; x.strokeStyle = '#2b1a18'; x.stroke();
  };
  lobe(58, 42, 62, 32, -.38); lobe(40, 92, 40, 28, .55);
  x.fillStyle = '#fff';
  [[108, 20], [114, 34], [98, 12], [66, 108], [52, 114]].forEach(([px, py]) => { x.beginPath(); x.arc(px, py, 3, 0, 6.283); x.fill(); });
  const t = new T.CanvasTexture(c); t.encoding = T.sRGBEncoding; return t;
}
const wingGeo = new T.PlaneGeometry(.24, .24).rotateX(Math.PI / 2).translate(.12, 0, 0);
const bodyGeo = new T.SphereGeometry(.018, 8, 8).scale(1, 1, 5);
const bodyMat = new T.MeshLambertMaterial({ color: 0x2b1a18 });
const COLORS = [['#e6318a', '#ffb3d6'], ['#f4a9c4', '#fff0f6'], ['#b64fd0', '#ffc4ee'], ['#e8b85a', '#fff3cf']];
const butterflies = Array.from({ length: 8 }, (_, i) => {
  const g = new T.Group(), mat = new T.MeshBasicMaterial({ map: wingTexture(...COLORS[i % 4]), alphaTest: .5, side: T.DoubleSide });
  const wings = [1, -1].map(side => {
    const pivot = new T.Group(), w = new T.Mesh(wingGeo, mat);
    w.scale.x = side; pivot.add(w); g.add(pivot); return pivot;
  });
  g.add(new T.Mesh(bodyGeo, bodyMat)); scene.add(g);
  return { g, wings, cx: R(-3, 3), cy: R(.9, 1.6), cz: R(-4, 1.5), ph: R(0, 20) };
});
function flight(b, t, out) {
  return out.set(
    b.cx + Math.sin(t * .31 + b.ph) * 1.5 + Math.sin(t * .83 + b.ph * 2) * .5,
    b.cy + Math.sin(t * 1.3 + b.ph) * .3 + Math.sin(t * 5 + b.ph) * .05,
    b.cz + Math.cos(t * .27 + b.ph * 3) * 1.5 + Math.sin(t * .7) * .3);
}

/* ========== Fireflies ========== */
(() => {
  const P = [], ph = [];
  for (let i = 0; i < 90; i++) { P.push(R(-6, 6), R(.2, 2), R(-8, 3)); ph.push(R(0, 30)); }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(P, 3));
  g.setAttribute('ph', new T.Float32BufferAttribute(ph, 1));
  const pts = new T.Points(g, new T.ShaderMaterial({
    uniforms: { uT: wind.uT, uN: sky.uN }, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    vertexShader: `attribute float ph; uniform float uT, uN; varying float a;
      void main(){ vec3 p = position + vec3(sin(uT*.4+ph), sin(uT*.7+ph*2.)*.5, cos(uT*.3+ph)) * .4;
        vec4 mv = modelViewMatrix * vec4(p,1.); a = pow(sin(uT*1.5+ph*3.)*.5+.5, 3.);
        gl_PointSize = (70. + uN*90.) / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float a; void main(){
      float g = smoothstep(.5, 0., length(gl_PointCoord - .5));
      gl_FragColor = vec4(1., .88, .42, g * g * a); }`
  }));
  pts.frustumCulled = false; scene.add(pts);
})();

/* ========== Look, zoom, breeze and touch ========== */
const view = { yaw: 0, pitch: .16, dist: 7 }, target = new T.Vector3(0, 1.2, -1.6);
const el = renderer.domElement, ray = new T.Raycaster(), ndc = new T.Vector2();
const pointers = new Map(), head = new T.Vector3();
let travel = 0, multi = false;
const zoom = d => view.dist = clamp(d, 2.4, 11);
const aim = e => ray.setFromCamera(ndc.set(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2), camera);
const headPos = f => f.m.localToWorld(head.set(f.v.bend, f.v.H, 0));
const span = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };

function breeze(e, dx, dy) {
  aim(e);
  let k = (.45 - ray.ray.origin.y) / ray.ray.direction.y;   // where the finger meets the flower layer
  const len = Math.hypot(dx, dy);
  if (!len) return;
  if (k <= 0 || k > 14) k = 7;
  const g = wind.uG.value, s = Math.sin(view.yaw), c = Math.cos(view.yaw);
  g.x = ray.ray.origin.x + ray.ray.direction.x * k;
  g.y = ray.ray.origin.z + ray.ray.direction.z * k;
  g.z = Math.min(1, g.z + len * .025);
  wind.uD.value.set((dx * c + dy * s) / len, (dy * c - dx * s) / len);
}
function touch(e) {
  aim(e);
  let best = null, near = 1e9;
  flowers.forEach(f => {
    if (f.indoor && !visit) return;
    const h = headPos(f), r = f.hit * f.m.scale.x;
    if (ray.ray.distanceSqToPoint(h) > r * r) return;
    const d = h.distanceTo(camera.position);
    if (d < near) near = d, best = f;
  });
  let spot = null;
  hotspots.forEach(q => {
    if (q.indoor && !visit) return;
    q.obj.localToWorld(head.copy(q.local));
    if (ray.ray.distanceSqToPoint(head) > q.r * q.r) return;
    const d = head.distanceTo(camera.position) - .7;       // decorations win near-ties with flowers
    if (d < near) near = d, spot = q;
  });
  if (spot) return void spot.fn(spot.obj.localToWorld(head.copy(spot.local)));
  if (!best) {
    if (!visit && ray.ray.distanceSqToPoint(CONS) < 9) return approach();
    const k = -ray.ray.origin.y / ray.ray.direction.y;          // a tap on open snow leaves a print
    if (k > 0 && k < 14) {
      const x = ray.ray.origin.x + ray.ray.direction.x * k, z = ray.ray.origin.z + ray.ray.direction.z * k;
      stamp(x, z, 2.2); burst(head.set(x, ground(x, z) + .08, z), ICE, 10, .35, 30, .8);
      return;
    }
    if (ray.ray.direction.y > -.06) {                  // double-tap the sky: sunset <-> night
      const now = e.timeStamp;
      if (now - lastSky < 450) night = 1 - night, lastSky = 0; else lastSky = now;
    }
    return;
  }
  best.vx += ray.ray.direction.x * 1.8 + R(-.5, .5);
  best.vz += ray.ray.direction.z * 1.8;
  if (best.goal === 0) best.goal = 1;                                   // bud: bloom
  else if (best.cur > .95 && performance.now() > best.rest) {           // bloom: shed petals
    best.rest = performance.now() + 700;
    release(headPos(best), best.v.petal);
  }
}
el.addEventListener('pointerdown', e => {
  el.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) travel = 0, multi = false; else multi = true;
});
el.addEventListener('pointermove', e => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y, before = pointers.size === 2 ? span() : 0;
  p.x = e.clientX; p.y = e.clientY;
  travel += Math.hypot(dx, dy);
  if (pointers.size === 2) return void zoom(view.dist * before / Math.max(1, span()));
  if (multi) return;
  view.yaw -= dx * .004;
  view.pitch = clamp(view.pitch + dy * .003, -.1, .85);
  breeze(e, dx, dy);
});
const lift = e => {
  if (pointers.delete(e.pointerId) && e.type === 'pointerup' && !multi && travel < 10) touch(e);
};
el.addEventListener('pointerup', lift);
el.addEventListener('pointercancel', lift);
el.addEventListener('wheel', e => { e.preventDefault(); zoom(view.dist * Math.exp(e.deltaY * .001)); }, { passive: false });

function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.fov = camera.aspect < 1 ? 64 : 48;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', resize);
resize();

/* ========== Christmas magic: trees, lanterns, snow and day/night ========== */
const hotspots = [];
let night = 0, lastSky = 0;
const PR = renderer.getPixelRatio(), V3 = (x, y, z) => new T.Vector3(x, y, z);
const spot = (obj, local, r, fn) => hotspots.push({ obj, local, r, fn });
const glowTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,240,200,1)'); g.addColorStop(.35, 'rgba(255,190,100,.4)'); g.addColorStop(1, 'rgba(255,170,90,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new T.CanvasTexture(c);
})();
const glowOpts = () => ({ map: glowTex, transparent: true, depthWrite: false, blending: T.AdditiveBlending });
const halo = (parent, y, size) => {
  const h = new T.Sprite(new T.SpriteMaterial(glowOpts())); h.position.y = y; h.scale.setScalar(size); parent.add(h); return h;
};

/* Pooled sparkles: ornaments, lanterns, frost and shooting stars all share these */
const SN = MOBILE ? 280 : 500, sp = Array.from({ length: SN }, () => ({ v: V3(0, 0, 0), life: 0, max: 1, g: 0 }));
const sg = new T.BufferGeometry(), sPos = new T.BufferAttribute(new Float32Array(SN * 3), 3),
  sCol = new T.BufferAttribute(new Float32Array(SN * 3), 3), sSize = new T.BufferAttribute(new Float32Array(SN), 1),
  sA = new T.BufferAttribute(new Float32Array(SN), 1);
sg.setAttribute('position', sPos); sg.setAttribute('c', sCol); sg.setAttribute('s', sSize); sg.setAttribute('a', sA);
const sparks = new T.Points(sg, new T.ShaderMaterial({
  transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { uPR: { value: PR } },
  vertexShader: `attribute vec3 c; attribute float s, a; uniform float uPR; varying vec3 vc; varying float va;
    void main(){ vc = c; va = a; vec4 mv = modelViewMatrix * vec4(position,1.); gl_PointSize = s * uPR / -mv.z; gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `varying vec3 vc; varying float va; void main(){
    vec2 q = abs(gl_PointCoord - .5); float g = smoothstep(.5,0.,length(q)) + smoothstep(.05,0.,min(q.x,q.y)) * smoothstep(.5,0.,max(q.x,q.y));
    gl_FragColor = vec4(vc, g * va); }`
}));
sparks.frustumCulled = false; scene.add(sparks);
let si = 0;
const GOLD = new T.Color('#ffd36b'), ROSE = new T.Color('#ff8fc4'), ICE = new T.Color('#eaf4ff');
function burst(pos, color, n, speed, size = 45, life = 1.4, grav = .5) {
  for (let i = 0; i < n; i++) {
    const p = sp[si];
    sPos.setXYZ(si, pos.x, pos.y, pos.z); sCol.setXYZ(si, color.r, color.g, color.b); sSize.setX(si, size * R(.5, 1.2));
    p.v.set(R(-1, 1), R(-1, 1), R(-1, 1)).multiplyScalar(speed); p.life = p.max = life * R(.6, 1.2); p.g = grav;
    si = (si + 1) % SN;
  }
  sCol.needsUpdate = sSize.needsUpdate = true;
}

/* Decorated trees */
const ornGeo = new T.SphereGeometry(1, 14, 10), ORN = ['#ff6fae', '#fff6fb', '#f0c25a', '#d6247c'].map(col);
const gold = new T.MeshStandardMaterial({ color: col('#f2c25e'), metalness: .6, roughness: .3, emissive: col('#6a4310'), side: T.DoubleSide });
const bellGeo = new T.LatheGeometry([[.01, 0], [.32, -.08], [.46, -.45], [.58, -.82], [.85, -1]].map(q => new T.Vector2(...q)), 14);
const bowGeo = (() => {
  const b = builder(), a = col('#e83e8c'), l = col('#ffb6d5');
  [-1, 1].forEach(d => {
    b.grid(12, 1, I, (u, v, p) => { const k = u * 6.283, w = (1 - Math.cos(k)) / 2; p.set(d * w, Math.sin(k) * w * .45, (v - .5) * .3 + w * .1); return v ? l : a; });
    b.grid(1, 4, I, (u, v, p) => { p.set(d * v * .55 + (u - .5) * .28, -v * 1.1, .08 * Math.sin(v * 3)); return a; });
  });
  return b.geo();
})();
const bowMat = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide, emissive: 0x2a0815 });
const starShape = new T.Shape();
for (let i = 0; i < 10; i++) {
  const a = i * Math.PI / 5 + Math.PI / 2, r = i % 2 ? .42 : 1;
  starShape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);
}
const starGeo = new T.ExtrudeGeometry(starShape, { depth: .25, bevelEnabled: false }).translate(0, 0, -.12);
const starMat = new T.MeshBasicMaterial({ color: 0xffdc7a });
const bells = [], ornaments = [], trees = [], fullPine = pineGeo(32);
const rim = (k, a, out = 1) => V3(Math.cos(a) * .4 * (1 - k / 8.2) * out, .16 + k * .118, Math.sin(a) * .4 * (1 - k / 8.2) * out);

TREES.forEach(([x, z, h], ti) => {
  const main = ti === 0, tree = new T.Group();
  tree.position.set(x, ground(x, z) - .05, z); tree.scale.setScalar(h); scene.add(tree);
  const body = new T.Mesh(fullPine, pineMat); body.castShadow = true; tree.add(body);

  const count = main ? 54 : 22, balls = new T.InstancedMesh(ornGeo, new T.MeshStandardMaterial({ metalness: .45, roughness: .22, emissive: col('#3a1426') }), count);
  const d = new T.Object3D(), mine = [];
  for (let i = 0; i < count; i++) {
    const at3 = rim(i % 6, i * 2.4 + ti, 1.02), r = (main ? .11 : .075) * R(.8, 1.15) / h;
    d.position.copy(at3); d.scale.setScalar(r); d.updateMatrix(); balls.setMatrixAt(i, d.matrix); balls.setColorAt(i, ORN[i % 4]);
    const o = { balls, i, base: ORN[i % 4], glow: 0, when: 0, s: at3.y };
    mine.push(o); ornaments.push(o);
    spot(tree, at3, Math.max(.13, r * h * 1.6), w => { o.glow = 1; burst(w, GOLD, 14, .35); });
  }
  tree.add(balls);

  const L = main ? 300 : 110, P = [], S = [];
  for (let i = 0; i < L; i++) {
    const q = i / L, a = q * 6.283 * (main ? 9 : 6), r = .41 * (1 - q * .92) + .012;
    P.push(Math.cos(a) * r, .15 + q * .86, Math.sin(a) * r); S.push(q);
  }
  const lg = new T.BufferGeometry();
  lg.setAttribute('position', new T.Float32BufferAttribute(P, 3)); lg.setAttribute('q', new T.Float32BufferAttribute(S, 1));
  const act = { value: -99 };
  tree.add(new T.Points(lg, new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    uniforms: { uT: wind.uT, uN: sky.uN, uAct: act, uPR: { value: PR } },
    vertexShader: `attribute float q; uniform float uT, uN, uAct, uPR; varying vec3 c; varying float a;
      void main(){ float age = uT - uAct, lit = step(q, age*.4) * (1. - smoothstep(5., 8., age));
        float front = exp(-pow((q - age*.4)*16., 2.)) * step(age, 3.);
        a = .45 + .25*sin(uT*3. + q*430.) + uN*.3 + lit*.5 + front;
        c = mix(vec3(1.,.76,.32), vec3(1.,.55,.8), step(.75, fract(q*37.)));
        vec4 mv = modelViewMatrix * vec4(position,1.); gl_PointSize = (48. + uN*22. + lit*35. + front*90.) * uPR / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec3 c; varying float a; void main(){ float g = smoothstep(.5,0.,length(gl_PointCoord-.5)); gl_FragColor = vec4(c + g*g*.4, g*a); }`
  })));

  for (let i = 0; i < (main ? 9 : 3); i++) {
    const p = rim(1 + i % 4, i * (main ? 1.9 : 2.3) + .7, 1.1), bell = new T.Mesh(bellGeo, gold);
    bell.position.copy(p); bell.scale.setScalar((main ? .2 : .14) / h); tree.add(bell);
    const b = { m: bell, amp: .06 }; bells.push(b);
    spot(tree, p.clone().add(V3(0, -.1 / h, 0)), .2, w => { b.amp = .9; burst(w, GOLD, 8, .25); });
  }
  for (let i = 0; i < (main ? 12 : 4); i++) {
    const p = rim(i % 5, i * 2.1 + 2, 1.05), bow = new T.Mesh(bowGeo, bowMat);
    bow.position.copy(p); bow.rotation.y = Math.atan2(p.x, p.z); bow.scale.setScalar((main ? .2 : .14) / h); tree.add(bow);
  }
  const lumps = new T.InstancedMesh(new T.SphereGeometry(1, 8, 5), moundMat, 49), u = new T.Object3D();
  for (let i = 0; i < 49; i++) {
    const k = i % 7, p = rim(k, i * 2.399, .9), size = 1 - k / 10;
    u.position.copy(p); u.rotation.y = -Math.atan2(p.z, p.x);
    u.scale.set(.035 * size, .013, .06 * size * R(.6, 1.2)); u.updateMatrix(); lumps.setMatrixAt(i, u.matrix); lumps.setColorAt(i, new T.Color(1, 1, 1));   // r128: shared material needs colours on both
  }
  tree.add(lumps);
  const star = new T.Mesh(starGeo, starMat); star.position.y = 1.1; star.scale.setScalar((main ? .34 : .18) / h); tree.add(star);
  const rec = { tree, star, act, halo: halo(tree, 1.1, (main ? 1.6 : .8) / h) };
  trees.push(rec);
  spot(tree, V3(0, 1.1, 0), main ? .5 : .3, w => {
    act.value = wind.uT.value; mine.forEach(o => o.when = act.value + clamp(o.s - .15, 0, 1) * 2.5); burst(w, GOLD, 60, 1.1, 60, 2);
  });
});

/* Lanterns along the path */
const lampLight = new T.PointLight(0xffb45c, 0, 4.5, 1.6); scene.add(lampLight);
const metal = new T.MeshLambertMaterial({ color: col('#6d3a5a') }), box = new T.BoxGeometry(.15, .19, .15);
const lamps = [3.8, 2.2, .6, -1.1, -2.9, -4.7, -6.3].map((z, i) => {
  const x = pathX(z) + (i % 2 ? .78 : -.78), g = new T.Group();
  g.position.set(x, ground(x, z), z); scene.add(g);
  const add = (geo, mat, y) => { const m = new T.Mesh(geo, mat); m.position.y = y; m.castShadow = true; g.add(m); return m; };
  add(new T.CylinderGeometry(.022, .035, .5, 8), metal, .25);
  const glass = add(box, new T.MeshBasicMaterial({ color: 0xffd58a }), .6);
  [-1, 1].forEach(a => [-1, 1].forEach(b => add(new T.CylinderGeometry(.01, .01, .21, 5), gold, .6).position.set(a * .08, .6, b * .08)));
  add(new T.ConeGeometry(.15, .11, 4).rotateY(Math.PI / 4), metal, .75);
  add(new T.SphereGeometry(.05, 8, 6).scale(1.3, .6, 1.3), new T.MeshLambertMaterial({ color: col('#fff8fd') }), .8);
  const pool = add(new T.PlaneGeometry(1.7, 1.7).rotateX(-Math.PI / 2), new T.MeshBasicMaterial(glowOpts()), .09);
  pool.castShadow = false;
  const lamp = { g, glass, pool, halo: halo(g, .6, .7), boost: 0 };
  spot(g, V3(0, .6, 0), .28, w => {
    lamp.boost = 1; lampLight.position.copy(w);
    burst(w, i % 2 ? ROSE : GOLD, i % 3 ? 26 : 8, .45, 45, 2.2, -.15);
  });
  return lamp;
});

/* Hidden ornaments half buried in the snow */
const hidden = [[-2.2, 3], [3.9, 1], [-4.2, .8], [2.2, -3.1], [-2, -5.2], [5.4, -4.2]].map(([x, z], i) => {
  const m = new T.Mesh(ornGeo, new T.MeshStandardMaterial({ color: ORN[i % 4], metalness: .5, roughness: .2, emissive: col('#4a1a30') }));
  const y = ground(x, z) + .025, q = { m, y, v: 0 };
  m.scale.setScalar(.075); m.position.set(x, y, z); scene.add(m);
  spot(m, V3(0, 0, 0), .2, w => { q.v = 2.2; burst(w, ROSE, 30, .7); shoot(); });
  return q;
});

/* Shooting stars */
const stars = [];
function shoot() {
  const d = Math.random() < .5 ? 1 : -1;
  stars.push({ p: V3(-d * R(5, 22), R(10, 17), -48), v: V3(d * R(16, 24), -R(4, 8), 0), life: 1.3 });
}

/* Snowfall, computed on the GPU: drifting flakes, swipe swirls and a glint on landing */
const drift2 = { value: 0 };
(() => {
  const P = [], S = [];
  for (let i = 0; i < (MOBILE ? 700 : 2000); i++) { P.push(R(-14, 14), R(0, 9), R(-16, 9)); S.push(rand()); }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('s', new T.Float32BufferAttribute(S, 1));
  const pts = new T.Points(g, new T.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uT: wind.uT, uG: wind.uG, uD: wind.uD, uDrift: drift2, uPR: { value: PR } },
    vertexShader: `attribute float s; uniform float uT, uDrift, uPR; uniform vec3 uG; uniform vec2 uD; varying float land;
      void main(){ vec3 p = position; p.y = mod(p.y - uT*(.22 + s*.4), 9.);
        p.x = mod(p.x + uDrift*(.5+s) + 14., 28.) - 14. + sin(uT*.8 + s*40.)*.25; p.z += cos(uT*.6 + s*55.)*.2;
        land = (1. - smoothstep(.06, .32, p.y)) * step(.55, fract(s*17.));
        vec2 d = p.xz - uG.xy; float f = uG.z * max(0., 1. - length(d)/2.8);
        p.xz += vec2(-d.y, d.x)*f*.9 + uD*f*.7; p.y += f*.4*sin(s*30. + uT*5.);
        vec4 mv = modelViewMatrix * vec4(p,1.); gl_PointSize = min((14. + s*s*40.)*(1. + land*.8)*uPR / -mv.z, 14.*uPR); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float land; void main(){ float d = length(gl_PointCoord - .5);
      gl_FragColor = vec4(mix(vec3(1.), vec3(1.,.82,.55), land), smoothstep(.5,.12,d) * .9); }`
  }));
  pts.frustumCulled = false; scene.add(pts);
})();

/* Per-frame update */
const tones = [[hemi.color, '#ffd9ea', '#9377d8'], [hemi.groundColor, '#d9b8c8', '#372050'], [sun.color, '#ffc4b0', '#aab6ff'], [scene.fog.color, '#f0b8d0', '#3b1a55']]
  .map(([out, a, b]) => [out, new T.Color(a), new T.Color(b)]);
const tint = new T.Color();
let gustAt = 9, gustFrom = -9, frostAt = 0, starAt = 5, surpriseAt = 22;
function winter(dt, t) {
  sky.uT.value = t;
  const n = sky.uN.value = clamp(sky.uN.value + (night ? dt : -dt) * .4, 0, 1);
  tones.forEach(([out, a, b]) => out.copy(a).lerp(b, n));
  hemi.intensity = lerp(.7, .55, n); sun.intensity = lerp(.65, .4, n);
  windowMat.color.set(0xffc96e).multiplyScalar(.9 + n * .25);

  if (t > gustAt) gustFrom = t, gustAt = t + R(10, 18);        // occasional strong gust
  const age = t - gustFrom, storm = wind.uS.value = age < 3.5 ? Math.sin(age / 3.5 * Math.PI) : 0;
  drift2.value += dt * (.12 + storm * 1.4);

  trees.forEach((q, i) => {
    q.tree.rotation.z = Math.sin(t * 2.2 + i) * (.002 + storm * .014);
    q.star.rotation.y = Math.sin(t * .8 + i) * .6;
    q.halo.material.opacity = .45 + n * .4 + .1 * Math.sin(t * 2 + i);
  });
  bells.forEach((b, i) => { b.amp = Math.max(.05 + storm * .3, b.amp * Math.exp(-dt * 1.3)); b.m.rotation.z = Math.sin(t * 9 + i) * b.amp; });

  ornaments.forEach(o => {
    if (o.when && t >= o.when) o.glow = 1, o.when = 0;
    if (o.glow <= 0) return;
    o.glow = Math.max(0, o.glow - dt * .55);
    o.balls.setColorAt(o.i, tint.copy(o.base).multiplyScalar(1 + o.glow * (2.5 + Math.sin(t * 14))));
    o.balls.instanceColor.needsUpdate = true;
  });

  lamps.forEach((l, i) => {
    l.boost = Math.max(0, l.boost - dt * .22);
    const f = 1 + .08 * Math.sin(t * 7 + i * 3) + .05 * Math.sin(t * 17 + i);
    l.glass.material.color.set(0xffc978).multiplyScalar((.9 + l.boost * .35) * f);
    l.halo.material.opacity = clamp((.35 + n * .45 + l.boost) * f, 0, 1); l.halo.scale.setScalar(.7 + l.boost * .8);
    l.pool.material.opacity = clamp((.15 + n * .5 + l.boost * .8) * f, 0, 1); l.pool.scale.setScalar(1 + l.boost * .5);
  });
  lampLight.intensity = Math.max(...lamps.map(l => l.boost)) * 2.2;

  hidden.forEach(q => {
    q.m.position.y += q.v * dt; q.v -= dt * 5;
    if (q.m.position.y < q.y) q.m.position.y = q.y, q.v = 0;
    q.m.rotation.y += dt;
  });

  if (t > frostAt) {                                             // frost glints on the flowers
    frostAt = t + .3;
    const f = flowers[Math.floor(Math.random() * flowers.length)];
    burst(headPos(f), ICE, 2, .12, 30, 1.6, .05);
  }
  if (t > starAt) { starAt = t + R(5, 13) * (2 - n); shoot(); }
  if (t > surpriseAt) {                                          // aurora flare, or a little star shower
    surpriseAt = t + R(25, 45);
    if (Math.random() < .65) sky.uA.value = 1.25; else shoot(), shoot(), shoot();
  }
  sky.uA.value = Math.max(0, sky.uA.value - dt * .2);
  for (let i = stars.length - 1; i >= 0; i--) {
    const q = stars[i];
    q.p.addScaledVector(q.v, dt); q.life -= dt;
    burst(q.p, ICE, 2, .15, 230, .5, 0);
    if (q.life <= 0) stars.splice(i, 1);
  }

  sp.forEach((p, i) => {
    if (p.life <= 0) { sA.setX(i, 0); return; }
    p.life -= dt; p.v.y -= p.g * dt; p.v.multiplyScalar(1 - dt * .8);
    sPos.setXYZ(i, sPos.getX(i) + p.v.x * dt, sPos.getY(i) + p.v.y * dt, sPos.getZ(i) + p.v.z * dt);
    sA.setX(i, clamp(p.life / p.max * 1.5, 0, 1));
  });
  sPos.needsUpdate = sA.needsUpdate = true;
}

/* ========== The Enchanted Christmas Conservatory ========== */
const WH = 2.9, CX = 0, CZ = -12.5, CY = .1, CONS = V3(CX, 2, CZ);
const inCons = (geo, mat, y) => { const m = new T.Mesh(geo, mat); m.position.set(CX, CY + y, CZ); scene.add(m); return m; };
const ring = (r, tube, mat, y) => inCons(new T.TorusGeometry(r, tube, 6, 64).rotateX(Math.PI / 2), mat, y);
const white = new T.MeshLambertMaterial({ color: col('#fff6fc') }), pine = new T.MeshLambertMaterial({ color: col('#2f6650') });
(() => {
  const glass = new T.MeshPhongMaterial({ color: col('#ff9fc8'), transparent: true, opacity: .24, shininess: 140,
    specular: 0xffffff, emissive: col('#5a2038'), side: T.DoubleSide, depthWrite: false });
  inCons(new T.CylinderGeometry(3, 3, WH, 48, 1, true, .45, Math.PI * 2 - .9), glass, WH / 2);       // doorway faces the path
  inCons(new T.SphereGeometry(3, 48, 14, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, .75, 1), glass, WH);
  const curve = pts => new T.TubeGeometry(new T.CatmullRomCurve3(pts), 24, .035, 5);
  const domeRib = curve(Array.from({ length: 9 }, (_, i) => V3(0, WH + 2.25 * Math.sin(i / 8 * 1.5708), 3 * Math.cos(i / 8 * 1.5708))));
  const at16 = i => (i + .5) / 16 * Math.PI * 2;
  instances(domeRib, gold, 16, (d, c, i) => { d.position.set(CX, CY, CZ); d.rotation.set(0, at16(i), 0); });
  instances(new T.CylinderGeometry(.045, .045, WH, 6), gold, 14, (d, c, i) => {
    const a = at16(i + 1); d.position.set(CX + Math.sin(a) * 3, CY + WH / 2, CZ + Math.cos(a) * 3);
  });
  [.06, WH].forEach(y => ring(3, .07, gold, y));
  ring(2.3, .03, gold, WH + 1.44); ring(3.12, .09, white, WH + .1); ring(3.05, .13, pine, WH - .1);                // snowy eave + garland
  inCons(new T.SphereGeometry(3.04, 32, 6, 0, Math.PI * 2, 0, .42).scale(1, .75, 1), white, WH);     // snow on the roof
  inCons(new T.CylinderGeometry(.3, .4, .45, 8), gold, WH + 2.35);
  inCons(starGeo, starMat, WH + 2.9).scale.setScalar(.35);
  const arch = inCons(new T.TorusGeometry(1.34, .11, 8, 32, Math.PI), pine, 1.5); arch.position.z += 2.72;
  [-1, 1].forEach(d => { const m = inCons(new T.CylinderGeometry(.09, .11, 1.5, 8), gold, .75); m.position.x += d * 1.34; m.position.z += 2.72; });
  [-1.34, 0, 1.34].forEach(x => {
    const b = inCons(bowGeo, bowMat, x ? 1.6 : 2.85); b.position.x += x; b.position.z += 2.86; b.scale.setScalar(.34);
  });
  instances(ornGeo, new T.MeshStandardMaterial({ metalness: .45, roughness: .25, emissive: col('#4a1830') }), 56, (d, c, i) => {
    const a = i / 56 * Math.PI * 2;
    d.position.set(CX + Math.sin(a) * 3.1, CY + WH - .25 - (i % 2) * .14, CZ + Math.cos(a) * 3.1); d.scale.setScalar(.085); c.copy(ORN[i % 4]);
  });
  instances(new T.IcosahedronGeometry(1, 1), white, 30, (d, c, i) => {                                // drifts at the base
    const a = .6 + i / 29 * (Math.PI * 2 - 1.2);
    d.position.set(CX + Math.sin(a) * 3.2, CY, CZ + Math.cos(a) * 3.2); d.scale.set(R(.25, .55), R(.12, .28), R(.25, .5));
  });
  inCons(new T.CircleGeometry(2.95, 48).rotateX(-Math.PI / 2), new T.MeshLambertMaterial({ color: col('#e9c9bd') }), .02);
})();
const warmFloor = inCons(new T.PlaneGeometry(10, 10).rotateX(-Math.PI / 2), new T.MeshBasicMaterial(glowOpts()), .06);
const heart = new T.PointLight(0xffc27a, .8, 10, 1.5); heart.position.set(CX, 2.4, CZ); scene.add(heart);

/* Indoor planting: the same procedural flowers, so touch, bend, bloom and petals all work */
const indoor = [];
for (let i = 0; i < 16; i++) {
  const a = .5 + (i * .618 % 1) * (Math.PI * 2 - 1), r = 2.55 + R(-.1, .1), s = [0, 1, 2, 0, 3, 5][i % 6];
  const x = CX + Math.sin(a) * r, z = CZ + Math.cos(a) * r, v = variants[s][i % 4], m = new T.Mesh(v.geo, flowerMat);
  const bud = SPECIES[s].bud > 0 ? 0 : 1;
  m.position.set(x, CY, z); m.scale.setScalar(R(.75, 1) + (i % 3) * .12); m.rotation.order = 'XZY'; m.morphTargetInfluences[0] = bud; scene.add(m);
  const f = { m, v, x, z, indoor: true, hit: SPECIES[s].hit, yaw: R(0, 6.3), ph: R(0, 6), cur: bud, goal: bud, bx: 0, bz: 0, vx: 0, vz: 0, rest: 0, delay: 1 + r };
  flowers.push(f); indoor.push(f);
}

/* Centerpiece: a giant magic peony in a golden urn */

const magicMat = flowerMat.clone(); magicMat.emissive = col('#ff5fa2'); magicMat.emissiveIntensity = 0; textured(magicMat, SURF.petal);
const big = new T.Mesh(variants[0][1].geo, magicMat); big.position.set(CX, CY + .97, CZ); big.scale.setScalar(.8);
big.morphTargetInfluences[0] = .15; scene.add(big);
const bigHead = V3(CX, CY + .97 + variants[0][1].H * .8, CZ), aura = halo(scene, 0, 1.6); aura.position.copy(bigHead);

/* Conservatory fairy lights: they ignite from the floor up to the cupola */
const uW = { value: 0 };
(() => {
  const P = [], Q = [], add = (a, r, y) => { P.push(CX + Math.sin(a) * r, CY + y, CZ + Math.cos(a) * r); Q.push(y / (WH + 2.4)); };
  for (let k = 0; k < 16; k++) for (let i = 0; i < 14; i++) { const t = i / 14 * 1.5708; add((k + .5) / 16 * 6.283, 3.06 * Math.cos(t), WH + 2.3 * Math.sin(t)); }
  for (let i = 0; i < 128; i++) add(i / 128 * 6.283, 2.82, WH - .3 - .25 * Math.abs(Math.sin(i / 8 * Math.PI)));
  for (let i = 0; i < 130; i++) { const a = i / 130 * 6.283; add(a, 3.12, WH - .08 + .07 * Math.sin(a * 24)); if (Math.abs(Math.sin(a / 2)) > .23) add(a, 3.05, .16); }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('q', new T.Float32BufferAttribute(Q, 1));
  scene.add(new T.Points(g, new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending, uniforms: { uT: wind.uT, uW, uPR: { value: PR } },
    vertexShader: `attribute float q; uniform float uT, uW, uPR; varying float a;
      void main(){ float lit = smoothstep(q - .05, q + .05, uW*1.15 - .06);
        a = mix(.28, .85 + .15*sin(uT*3. + position.x*17. + q*40.), lit);
        vec4 mv = modelViewMatrix * vec4(position,1.); gl_PointSize = (60. + lit*55.)*uPR / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float a; void main(){ float g = smoothstep(.5,0.,length(gl_PointCoord-.5)); gl_FragColor = vec4(vec3(1.,.76,.36) + g*g*.35, g*a); }`
  })));
})();

/* Approach, leave, and the Christmas Wish */
let globePulse = 0, visit = false, glide = 0, wishAt = -1, warmth = 0, nextPetals = 0;
const goal = target.clone(), HOME = target.clone();
const frame = (inside) => { visit = inside; glide = 2.8; goal.copy(inside ? V3(CX, 1.2, CZ) : HOME); };
function approach() { frame(true); }
el.addEventListener('pointerdown', () => glide = 0);
el.addEventListener('wheel', () => glide = 0, { passive: true });
hotspots.push({ obj: scene, local: bigHead, r: .55, indoor: true, fn: w => {
  globePulse = 1;
  if (wishAt < 0) wishAt = wind.uT.value;
  burst(w, GOLD, 50, 1, 55, 2);
} });

const warmTint = new T.Color('#ffd2a0');
function wishUpdate(dt, t) {
  if (visit && view.dist > 8.5 && !glide) frame(false);           // zoom out to return to the garden
  const k = 1 - Math.exp(-dt * 2);
  target.lerp(goal, k);
  if (glide > 0) {
    glide = Math.max(0, glide - dt);
    view.dist = lerp(view.dist, visit ? 3.8 : 7, k); view.pitch = lerp(view.pitch, visit ? .2 : .16, k);
    view.yaw -= Math.atan2(Math.sin(view.yaw), Math.cos(view.yaw)) * k;
  }
  const w = wishAt < 0 ? -1 : t - wishAt, pulse = .04 * Math.sin(t * 2);
  warmth = clamp((w - 1) / 6, 0, 1);
  uW.value = clamp((w - 1) / 5, 0, 1);
  const open = clamp(w / 4, 0, 1);
  big.morphTargetInfluences[0] = .15 + .85 * open * open * (3 - 2 * open);
  big.rotation.y = t * .08;
  magicMat.emissiveIntensity = open * (.09 + .2 * sky.uN.value + pulse);
  aura.material.opacity = .15 + open * .2 + pulse; aura.scale.setScalar(1.1 + open * .6 + globePulse);
  heart.intensity = .45 + warmth * .55 + sky.uN.value * (.35 + warmth);
  warmFloor.material.opacity = .05 + warmth * .08 + sky.uN.value * .18;
  [hemi.color, sun.color, scene.fog.color].forEach(c => c.lerp(warmTint, warmth * .18));
  hemi.intensity += warmth * .03;
  if (w < 0) return;
  indoor.forEach(f => { if (w > f.delay) f.goal = 1; });             // bloom ripples outward
  if (w > 2 && t > nextPetals) {                                     // petal shower, then a gentle lasting drift
    nextPetals = t + (w < 9 ? .4 : 2.5);
    release(V3(CX + R(-2, 2), R(2, 3.6), CZ + R(-2, 2)), Math.random() < .5 ? pink : cream);
  }
  if (w > 1.5 && Math.random() < dt * (w < 9 ? 30 : 7))
    burst(V3(CX + R(-2.4, 2.4), R(.3, 1.5), CZ + R(-2.4, 2.4)), GOLD, 1, .1, 40, 3, -.3);
  if (w > 5.5 && w - dt <= 5.5) {                                    // climax: the whole world answers
    sky.uA.value = 1.6; shoot(); shoot(); shoot();
    trees.forEach(q => q.act.value = t);
    burst(V3(CX, WH + 2.8, CZ), GOLD, 90, 2.2, 90, 2.5);
  }
}

/* ========== Exactly two Christmas cottages ========== */
function cottage(x, z, wall) {
  const g = new T.Group(); g.position.set(x, ground(x, z) - .03, z); g.rotation.y = -x * .03; scene.add(g);
  const lambert = (c, surf) => { const m = new T.MeshLambertMaterial({ color: col(c), emissive: col(c).multiplyScalar(.1) }); return surf ? textured(m, surf) : m; };
  const siding = lambert(wall, SURF.siding), shingle = lambert('#8d5a72', SURF.shingle), brick = lambert('#a9606a', SURF.brick),
    trim = lambert('#fff4ea'), wood = lambert('#6e3f4d', SURF.brick);
  const add = (geo, mat, px, py, pz, rz = 0) => { const m = new T.Mesh(geo, mat); m.position.set(px, py, pz); m.rotation.z = rz; g.add(m); return m; };
  const box = (w, h, d) => new T.BoxGeometry(w, h, d);
  add(box(3, 1.9, 2.2), siding, 0, .95, 0);
  const tri = new T.Shape(); tri.moveTo(-1.5, 0); tri.lineTo(1.5, 0); tri.lineTo(0, 1.3);
  add(new T.ExtrudeGeometry(tri, { depth: 2.2, bevelEnabled: false }), siding, 0, 1.9, -1.1);
  const a = Math.atan2(1.3, 1.5), sn = Math.sin(a), cs = Math.cos(a);
  [-1, 1].forEach(d => {                                            // shingled slopes under a thick snow layer
    const cx = d * (.75 + .06 * sn + .1 * cs), cy = 2.55 + .06 * cs - .1 * sn;
    add(box(2.25, .1, 2.6), shingle, cx, cy, 0, -d * a);
    add(box(1.85, .15, 2.68), moundMat, cx + d * (.11 * sn - .2 * cs), cy + .11 * cs + .2 * sn, 0, -d * a);
  });
  add(new T.CylinderGeometry(.13, .13, 2.7, 10).rotateX(Math.PI / 2), moundMat, 0, 3.3, 0);
  add(box(.36, 1.1, .36), brick, .75, 2.95, -.3); add(box(.48, .13, .48), moundMat, .75, 3.55, -.3);
  // arched door with wreath and bow
  add(box(.58, 1, .08), wood, 0, .5, 1.12);
  add(new T.CircleGeometry(.29, 18, 0, Math.PI), wood, 0, 1, 1.162);
  add(new T.TorusGeometry(.32, .045, 6, 20, Math.PI), trim, 0, 1, 1.165);
  [-.32, .32].forEach(px => add(box(.08, 1, .08), trim, px, .5, 1.14));
  add(new T.SphereGeometry(.035, 8, 6), gold, .18, .5, 1.19);
  add(new T.TorusGeometry(.17, .055, 8, 20), pine, 0, .92, 1.2);
  add(bowGeo, bowMat, 0, 1.09, 1.25).scale.setScalar(.15);
  add(box(.9, .12, .4), moundMat, 0, .04, 1.3);
  [[-.95, .95, 1], [.95, .95, 1], [0, 2.42, .72]].forEach(([px, py, k]) => {
    add(box(.68 * k, .72 * k, .06), trim, px, py, 1.11);
    add(new T.PlaneGeometry(.54 * k, .58 * k), windowMat, px, py, 1.145);
    add(box(.04 * k, .58 * k, .02), trim, px, py, 1.16); add(box(.54 * k, .04 * k, .02), trim, px, py, 1.16);
    add(box(.78 * k, .09, .16), moundMat, px, py - .4 * k, 1.17);
    const h = halo(g, py, 1.2 * k); h.position.set(px, py, 1.3); glows.push(h);
  });
  const bulbs = new T.InstancedMesh(ornGeo, new T.MeshBasicMaterial(), 18), u = new T.Object3D();
  for (let i = 0; i < 18; i++) {                                   // lights strung along the gable
    const d = i % 2 ? 1 : -1, k = i >> 1;
    u.position.set(d * (1.65 - k * .2), 1.76 + k * .173, 1.36); u.scale.setScalar(.045); u.updateMatrix();
    bulbs.setMatrixAt(i, u.matrix); bulbs.setColorAt(i, i % 3 ? GOLD : ORN[0]);
  }
  g.add(bulbs);
  const spill = add(new T.PlaneGeometry(3.6, 2.4).rotateX(-Math.PI / 2), new T.MeshBasicMaterial(Object.assign(glowOpts(), { opacity: .55 })), 0, .1, 2);
  spill.renderOrder = 1;
  g.updateMatrixWorld();
  [-1.4, -.8, .9, 1.45].forEach(px => { const p = g.localToWorld(V3(px, 0, 1.15)); bases.push([p.x, p.z, .3]); });
  return { chim: g.localToWorld(V3(.75, 3.65, -.3)) };
}
homes = [cottage(-5.35, -18, '#eba3bd'), cottage(5.45, -18, '#9fc9ea')];

/* Snow drifted against trunks, lanterns and walls */
lamps.forEach(l => bases.push([l.g.position.x, l.g.position.z, .17]));
TREES.forEach(([x, z, h]) => { for (let i = 0; i < 6; i++) bases.push([x + Math.cos(i) * h * .13, z + Math.sin(i) * h * .13, h * R(.1, .16)]); });
instances(new T.SphereGeometry(1, 10, 6), moundMat, bases.length, (d, c, i) => {
  const [x, z, r] = bases[i];
  d.position.set(x, ground(x, z) - .02, z); d.scale.set(r * 1.4, r * .38, r * 1.2); d.rotation.set(0, R(0, 6), 0);
});

/* ========== Living details: chimneys, windows, ponds, bridge, animals, prints ========== */
(() => {
  const P = [], A = [];
  homes.forEach(q => { for (let i = 0; i < 12; i++) { P.push(q.chim.x, q.chim.y, q.chim.z); A.push(i / 12 + rand() * .04); } });
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('a', new T.Float32BufferAttribute(A, 1));
  const smoke = new T.Points(g, new T.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uT: wind.uT, uD: drift2, uPR: { value: PR } },
    vertexShader: `attribute float a; uniform float uT, uD, uPR; varying float o;
      void main(){ float l = fract(a + uT*.09); vec3 p = position; p.y += l*2.2; p.x += l*l*1.1 + sin(uT + a*20.)*.12*l + sin(uD)*.2*l;
        o = (1.-l)*.5; vec4 mv = modelViewMatrix * vec4(p,1.); gl_PointSize = (180. + l*600.)*uPR / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float o; void main(){ gl_FragColor = vec4(.93,.88,.95, smoothstep(.5,.1,length(gl_PointCoord-.5))*o); }`
  }));
  smoke.frustumCulled = false; scene.add(smoke);
})();

// frozen ponds: glossy ice plus soft smears of reflected lamplight
const ice = textured(new T.MeshPhongMaterial({ color: col('#a9b6e8'), shininess: 160, specular: 0xffe6c8 }),
  'diffuseColor.rgb *= .85 + .2*vn(vO*5.) + .1*vn(vO*23.);',
  `{ float a = pow(vn(vec3(vO.x*8. + sin(vO.z*7. + uT)*.3, uT*.35, vO.z*2.)), 5.);
    float b = pow(vn(vec3(vO.x*5. - uT*.2, 9., vO.z*14. + sin(uT*.6))), 6.);
    gl_FragColor.rgb += vec3(1.,.74,.45)*a*.8 + vec3(1.,.55,.8)*b*.7; }`);
FLATS.slice(1, 3).forEach(([x, z, r, y]) => {
  const p = new T.Mesh(new T.CircleGeometry(r * .8, 40).rotateX(-Math.PI / 2), ice); p.position.set(x, y + .012, z); p.receiveShadow = true; scene.add(p);
  [-.4, .05, .45].forEach((o, i) => {
    const q = new T.Mesh(new T.PlaneGeometry(.16, r).rotateX(-Math.PI / 2), new T.MeshBasicMaterial(Object.assign(glowOpts(), { opacity: .45, color: i % 2 ? 0xff9ccc : 0xffd08a })));
    q.position.set(x + o * r, y + .02 + i * .001, z); scene.add(q);
  });
});
(() => {   // arched snow bridge over the eastern pond
  const [x, z] = FLATS[1], arc = u => V3(x - 1.6 + u * 3.2, .02 + Math.sin(u * Math.PI) * .55, z);
  instances(new T.BoxGeometry(.17, .07, .8), new T.MeshLambertMaterial({ color: col('#b4788c') }), 20, (d, c, i) => {
    const u = (i + .5) / 20; d.position.copy(arc(u)); d.rotation.set(0, 0, Math.atan(Math.cos(u * Math.PI) * .54)); c.setScalar(i % 3 ? 1 : 1.25);
  });
  [-.4, .4].forEach(o => {
    const pts = Array.from({ length: 9 }, (_, i) => arc(i / 8).add(V3(0, .36, o)));
    scene.add(new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(pts), 24, .04, 6), white));
    pts.filter((p, i) => i % 2 === 0).forEach(p => { const m = new T.Mesh(new T.CylinderGeometry(.03, .03, .36, 6), gold); m.position.set(p.x, p.y - .18, p.z); scene.add(m); });
  });
})();

/* Footprints */
const PRINTS = MOBILE ? 36 : 60, prints = Array.from({ length: PRINTS }, () => ({ x: 0, z: 0, life: 0, s: 1 }));
const printMesh = new T.InstancedMesh(new T.CircleGeometry(.05, 10).rotateX(-Math.PI / 2), new T.MeshLambertMaterial({ color: col('#a58bb5') }), PRINTS);
printMesh.frustumCulled = false; scene.add(printMesh);
let pi = 0;
function stamp(x, z, s = 1) { Object.assign(prints[pi], { x, z, s, life: 8 }); pi = (pi + 1) % PRINTS; }

/* Rabbits and deer */
const fur = new T.MeshLambertMaterial({ color: col('#9a7690') }), ball = new T.SphereGeometry(1, 10, 8), leg = new T.CylinderGeometry(1, .7, 1, 6);
function part(g, geo, x, y, z, sx, sy, sz) { const m = new T.Mesh(geo, fur); m.position.set(x, y, z); m.scale.set(sx, sy, sz); g.add(m); return m; }
function animal(deer, x, z) {
  const g = new T.Group(), head = new T.Group(); g.position.set(x, ground(x, z), z); g.rotation.y = R(0, 6.3);
  if (deer) {
    part(g, ball, 0, .62, 0, .22, .24, .42);
    [-.12, .12].forEach(a => [-.26, .26].forEach(b => part(g, leg, a, .24, b, .04, .5, .04)));
    head.position.set(0, .72, .32);
    part(head, leg, 0, .18, .08, .08, .4, .08).rotation.x = .4; part(head, ball, 0, .4, .22, .09, .09, .16);
    [-1, 1].forEach(a => { part(head, leg, a * .1, .6, .16, .016, .32, .016).rotation.z = -a * .5; part(head, leg, a * .19, .65, .16, .012, .18, .012).rotation.z = a * .4; });
  } else {
    part(g, ball, 0, .13, 0, .11, .12, .16); part(g, ball, 0, .15, -.17, .05, .05, .05);
    head.position.set(0, .23, .12);
    part(head, ball, 0, 0, 0, .08, .08, .09);
    [-.035, .035].forEach(a => part(head, ball, a, .13, -.02, .022, .1, .03));
  }
  g.add(head); scene.add(g);
  return { g, head, deer, x, z, hop: 0, wait: R(1, 6), ph: R(0, 9) };
}
const animals = [animal(true, -8.6, -10.5), animal(true, -7.5, -11.4), animal(true, 9.2, -4.5),
  animal(false, -5.6, .2), animal(false, 7.2, -5.8), animal(false, -3, -10.4), animal(false, 6.2, 2.2)];

function life(dt, t) {
  animals.forEach(a => {
    if (a.deer) { a.head.rotation.x = Math.max(0, Math.sin(t * .35 + a.ph)) * .9; return; }
    a.head.rotation.x = Math.sin(t * 2 + a.ph) * .12;
    if (a.hop <= 0 && (a.wait -= dt) < 0) {
      a.hop = 1; a.wait = R(1.5, 5);
      const home = Math.hypot(a.x - a.g.position.x, a.z - a.g.position.z) > 1;
      a.g.rotation.y = home ? Math.atan2(a.x - a.g.position.x, a.z - a.g.position.z) : a.g.rotation.y + R(-1.2, 1.2);
    }
    if (a.hop > 0) {
      a.hop -= dt * 2.2;
      const p = a.g.position;
      p.x += Math.sin(a.g.rotation.y) * dt; p.z += Math.cos(a.g.rotation.y) * dt;
      p.y = ground(p.x, p.z) + Math.max(0, Math.sin((1 - a.hop) * Math.PI)) * .22;
      if (a.hop <= 0) stamp(p.x, p.z);
    }
  });
  prints.forEach((p, i) => {
    p.life = Math.max(0, p.life - dt);
    dummy.position.set(p.x, ground(p.x, p.z) + .015, p.z); dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(p.s * Math.min(1, p.life / 2)); dummy.updateMatrix(); printMesh.setMatrixAt(i, dummy.matrix);
  });
  printMesh.instanceMatrix.needsUpdate = true;
  glows.forEach((h, i) => h.material.opacity = .22 + .28 * sky.uN.value + .05 * Math.sin(t * 5 + i * 2.3) + .03 * Math.sin(t * 13 + i));
}

/* ========== Gathering place and garden furnishings ========== */
// merge(): bake many coloured primitives into ONE geometry, so a whole chair or bench is a single draw call
function merge(parts) {
  const P = [], N = [], C = [], m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler();
  parts.forEach(([geo, hex, p = [0, 0, 0], k = [1, 1, 1], r = [0, 0, 0]]) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone(), c = col(hex);
    g.applyMatrix4(m.compose(new T.Vector3(...p), q.setFromEuler(e.set(...r)), new T.Vector3(...k)));
    for (const v of g.attributes.position.array) P.push(v);
    for (const v of g.attributes.normal.array) N.push(v);
    for (let i = 0; i < g.attributes.position.count; i++) C.push(c.r, c.g, c.b);
    g.dispose();
  });
  const out = new T.BufferGeometry();
  [['position', P], ['normal', N], ['color', C]].forEach(([n, a]) => out.setAttribute(n, new T.Float32BufferAttribute(a, 3)));
  return out;
}
const CYL = new T.CylinderGeometry(1, 1, 1, 14), BALL = new T.SphereGeometry(1, 10, 7), BOX = new T.BoxGeometry(1, 1, 1),
  CONE = new T.ConeGeometry(1, 1, 12), CUP = new T.CylinderGeometry(1, .7, 1, 12, 1, true),
  HOOP = new T.TorusGeometry(1, .1, 6, 24), ARC = new T.TorusGeometry(1, .13, 6, 16, Math.PI);
const [CREAM, PINK, BERRY, GLD, WHITE, ICY, GRN, WOOD, BROWN] =
  ['#fff1e2', '#f2a9c2', '#d4618a', '#e8bc5e', '#fbf7ff', '#b9d8f2', '#3f7058', '#b0707c', '#a5684c'];
const look = () => textured(new T.MeshStandardMaterial({ vertexColors: true, roughness: .48, metalness: .22, emissive: col('#24101c'), side: T.DoubleSide }), SURF.mound);
const propMat = look(), giftMat = look();                  // one for instanced props, one for single meshes (r128)
const put = (geo, list, mat = propMat) => {
  const m = instances(geo, mat, list.length, (d, c, i) => {
    const [x, y, z, ry = 0, k = 1] = list[i]; d.position.set(x, y, z); d.rotation.set(0, ry, 0); d.scale.setScalar(k);
  });
  m.castShadow = m.receiveShadow = true; return m;
};
const flat = [Math.PI / 2, 0, 0], TY = CY + .66;           // TY: table-top height

/* Rustic rosewood tea table with a lived-in Christmas tea setting */
const table = [
  // Warm timber pedestal and broad, softly rounded tabletop
  [CYL, '#76503f', [0, .10, 0], [.20, .16, .20]],
  [CYL, '#98664d', [0, .34, 0], [.13, .48, .13]],
  [CYL, '#76503f', [0, .56, 0], [.48, .055, .48]],
  [CYL, '#80533f', [0, .625, 0], [.91, .075, .91]],
  [CYL, '#bd8966', [0, .672, 0], [.94, .025, .94]],
  [HOOP, '#e0b779', [0, .665, 0], [.91, .91, .18], flat],
  // Four sturdy, slightly splayed legs and lower cross braces
  ...[[-1,-1],[-1,1],[1,-1],[1,1]].map(([x,z]) =>
    [CYL, '#80533f', [x*.57, .29, z*.57], [.075, .58, .075], [z*.10, 0, -x*.10]]),
  ...[[-1,1],[1,-1]].map(([x,z]) =>
    [BOX, '#a87555', [0, .19, 0], [.92, .055, .07], [0, Math.PI/4, 0]]),
  // Inlaid rose-gold rim and a soft pink linen runner
  [HOOP, '#e4c18a', [0, .69, 0], [.84, .84, .045], flat],
  [BOX, '#e8b8c9', [0, .694, -.04], [.34, .012, 1.28]],
  [BOX, '#f7dce5', [0, .702, -.04], [.24, .008, 1.08]],
  // Runner tassels
  ...[-1,1].flatMap(s => [-.12,0,.12].map(x =>
    [CYL, '#d9a7b8', [x, .68, s*.69], [.012, .075, .012], [s*.18,0,0]])),
  // Two proper saucers, porcelain cups, dark tea and tiny handles
  ...[-.53,.53].flatMap(x => [
    [CYL, '#fff8ee', [x, .711, .22], [.17, .018, .17]],
    [CYL, '#d9b7a5', [x, .724, .22], [.125, .012, .125]],
    [CUP, '#fff4e9', [x, .78, .22], [.09, .105, .09]],
    [CYL, '#684438', [x, .833, .22], [.075, .006, .075]],
    [HOOP, '#fff4e9', [x+.105, .78, .22], [.055, .055, .035], flat],
    [BALL, '#d9a7b8', [x, .742, .22], [.018,.018,.018]]
  ]),
  // A little tiered pastry stand with cakes and berries
  [CYL, '#d6a96d', [.02, .72, -.42], [.22, .025, .22]],
  [CYL, '#fff3e5', [.02, .75, -.42], [.18, .025, .18]],
  [CYL, '#bd805e', [.02, .79, -.42], [.13, .065, .13]],
  [CYL, '#d6a96d', [.02, .835, -.42], [.19, .018, .19]],
  [BALL, '#f3c3ce', [-.07,.88,-.42], [.075,.045,.075]],
  [BALL, '#f3c3ce', [.10,.88,-.42], [.075,.045,.075]],
  [BALL, '#a83f59', [.02,.93,-.42], [.025,.025,.025]],
  // Small teapot with lid, spout and curved handle
  [BALL, '#fff3e8', [.48,.78,-.28], [.14,.105,.13]],
  [CYL, '#fff3e8', [.48,.82,-.28], [.11,.035,.11]],
  [CONE, '#fff3e8', [.64,.79,-.28], [.045,.12,.045], [0,0,-1.05]],
  [BALL, '#e2b66d', [.48,.89,-.28], [.045,.025,.045]],
  [HOOP, '#fff3e8', [.34,.79,-.28], [.09,.09,.045], flat],
  // Small vase, evergreen sprigs, red berries and a candle lantern
  [CYL, '#d8a9b7', [-.02,.75,-.02], [.09,.12,.09]],
  [CYL, '#f4d8df', [-.02,.86,-.02], [.055,.08,.055]],
  ...Array.from({length:7},(_,i) => {
    const a=i*Math.PI*2/7;
    return [CONE, i%2 ? '#54785c' : '#718c68',
      [-.02+Math.cos(a)*.13,.91+(.04*(i%3)), -.02+Math.sin(a)*.13],
      [.025,.18,.025],[Math.cos(a)*.55,0,Math.sin(a)*.55]];
  }),
  ...Array.from({length:5},(_,i) => {
    const a=i*2.4;
    return [BALL, '#b64e62', [-.02+Math.cos(a)*.11,.98+(i%2)*.035,-.02+Math.sin(a)*.11],[.025,.025,.025]];
  }),
  [CYL, '#d9b06e', [-.58,.735,-.36], [.075,.045,.075]],
  [CYL, '#fff0cf', [-.58,.79,-.36], [.022,.09,.022]],
  [CONE, '#ffe7a4', [-.58,.86,-.36], [.027,.07,.027]]
];
// Fine tabletop plank seams and small brass corner details
for (let i=0;i<8;i++) {
  const a=i*Math.PI/4;
  table.push([BALL, '#d7ad78', [Math.cos(a)*.86,.686,Math.sin(a)*.86],[.018,.009,.018]]);
}
put(merge(table), [[CX, CY, CZ]]);

const chair = merge([[CYL, GLD, [0, .4, 0], [.25, .04, .25]], [BALL, BERRY, [0, .43, 0], [.23, .06, .23]],
  ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => [CYL, GLD, [a * .15, .2, b * .15], [.022, .42, .022], [b * .08, 0, -a * .08]]),
  [CYL, GLD, [-.18, .66, -.19], [.022, .5, .022]], [CYL, GLD, [.18, .66, -.19], [.022, .5, .022]], [ARC, GLD, [0, .9, -.19], [.18, .18, .18]],
  [BALL, PINK, [0, .76, -.19], [.15, .18, .035]], [BALL, GLD, [0, 1.09, -.19], [.035, .045, .035]]]);
// Exactly two chairs, placed opposite each other across the tea table.
put(chair, [Math.PI / 2, -Math.PI / 2].map(a => [CX + Math.sin(a) * 1.35, CY, CZ + Math.cos(a) * 1.35, a + Math.PI]));

/* Presents: each lid lifts to reveal a golden star, petals and sparkles */
const wraps = [[PINK, GLD], [WHITE, BERRY], [GLD, WHITE]].map(([a, b]) => ({
  body: merge([[BOX, a, [0, .13, 0], [.3, .26, .3]], [BOX, b, [0, .13, 0], [.06, .265, .305]], [BOX, b, [0, .13, 0], [.305, .265, .06]]]),
  lid: merge([[BOX, a, [0, .03, 0], [.34, .07, .34]], [BOX, b, [0, .032, 0], [.062, .075, .345]], [BOX, b, [0, .032, 0], [.345, .075, .062]],
    [HOOP, b, [-.06, .11, 0], [.055, .04, .12], [0, 0, .5]], [HOOP, b, [.06, .11, 0], [.055, .04, .12], [0, 0, -.5]], [BALL, b, [0, .085, 0], [.035, .03, .035]]])
}));
const surprise = new T.Mesh(starGeo, starMat); surprise.visible = false; scene.add(surprise);
let lastGift = null;
const gifts = [[1.75, .9, 1, 1], [2.05, .35, .75, 1], [-1.8, .95, 1.15, 1], [-2.1, .3, .8, 1], [.3, -2.1, 1.3, 1], [-1.9, -1.1, 1, 1], [1.8, 4.1, 1.1], [-2.05, 3.9, .9]]
  .map(([lx, lz, k, inside], i) => {
    const w = wraps[i % 3], g = new T.Group(), x = CX + lx, z = CZ + lz;
    g.position.set(x, inside ? CY + .03 : ground(x, z), z); g.scale.setScalar(k); g.rotation.y = i; scene.add(g);
    const body = new T.Mesh(w.body, giftMat), lid = new T.Mesh(w.lid, giftMat); lid.position.y = .26;
    body.castShadow = lid.castShadow = true; g.add(body, lid);
    const gift = { g, lid, age: 9 };
    hotspots.push({ obj: g, local: V3(0, .2, 0), r: .28 * k, indoor: !!inside, fn: pos => {
      gift.age = 0; lastGift = gift; burst(pos, GOLD, 34, .8, 45, 1.8); release(pos, pink);
    } });
    return gift;
  });

/* Lanterns (inside the gazebo and beside each bench) */
const lanternGeo = merge([[CYL, GLD, [0, .02, 0], [.09, .04, .09]], [CYL, BERRY, [0, .2, 0], [.02, .34, .02]], [CYL, GLD, [0, .38, 0], [.09, .025, .09]],
  ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => [CYL, GLD, [a * .06, .48, b * .06], [.008, .2, .008]]),
  [CONE, BERRY, [0, .63, 0], [.12, .1, .12]], [BALL, WHITE, [0, .67, 0], [.06, .025, .06]]]);
const posts = [...[1.15, -1.15, 2.6, -2.6].map(a => [CX + Math.sin(a) * 2.5, CY, CZ + Math.cos(a) * 2.5]),
  ...BENCHES.map(([x, z]) => [x, ground(x, z), z + .75])];
put(lanternGeo, posts);
const panesGlow = instances(BOX, new T.MeshBasicMaterial(), posts.length, (d, c, i) => {
  const [x, y, z] = posts[i]; d.position.set(x, y + .48, z); d.scale.set(.09, .17, .09);
});
const flames = posts.map(([x, y, z]) => { const h = halo(scene, 0, .55); h.position.set(x, y + .48, z); return h; });

/* Chandelier hoop above the table, with bells, stars and baubles; bows around the eave */
const HY = 2.75;
put(merge([[HOOP, GLD, [0, 0, 0], [.95, .95, .5], flat], [HOOP, GRN, [0, .02, 0], [.95, .95, 1], flat],
  [CYL, GLD, [0, 1.15, 0], [.012, 2.3, .012]]]), [[CX, HY, CZ]]);
const dangle = (part, hex, k, turn = [0, 0, 0]) => merge([[CYL, GLD, [0, -.14, 0], [.006, .28, .006]], [part, hex, [0, -.34, 0], k, turn]]);
const hangs = [dangle(bellGeo.clone().translate(0, .5, 0), GLD, [.1, .12, .1]), dangle(starGeo, '#ffd98a', [.095, .095, .2]), dangle(BALL, BERRY, [.075, .075, .075])]
  .map((geo, t) => {
    const at3 = [0, 1, 2, 3].map(i => { const a = (i * 3 + t) / 12 * 6.283; return V3(CX + Math.sin(a) * .95, HY, CZ + Math.cos(a) * .95); });
    return { at3, mesh: put(geo, at3.map(p => [p.x, p.y, p.z])) };
  });
for (let i = 0; i < 8; i++) {
  const a = (i + .5) / 8 * 6.283, b = new T.Mesh(bowGeo, bowMat);
  b.position.set(CX + Math.sin(a) * 2.9, CY + WH - .3, CZ + Math.cos(a) * 2.9); b.rotation.y = a; b.scale.setScalar(.2); scene.add(b);
}

/* The floating snow globe around the magic peony, with orbiting ice crystals */
const orb = new T.Group(); orb.position.copy(bigHead); scene.add(orb);
orb.add(new T.Mesh(new T.SphereGeometry(.5, 32, 20), new T.ShaderMaterial({          // glass: clear centre, bright rim and glint
  transparent: true, depthWrite: false,
  vertexShader: 'varying vec3 n, v; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.); n = normalize(normalMatrix * normal); v = -mv.xyz; gl_Position = projectionMatrix * mv; }',
  fragmentShader: `varying vec3 n, v; void main(){ vec3 N = normalize(n), V = normalize(v);
    float rim = pow(1. - abs(dot(N, V)), 2.), glint = pow(max(dot(N, normalize(vec3(-.4,.6,.7))), 0.), 60.);
    gl_FragColor = vec4(mix(vec3(.62,.76,1.), vec3(1.), glint), .07 + rim * .75 + glint * .8); }`
})));
const collar = new T.Mesh(new T.TorusGeometry(.27, .035, 8, 40).rotateX(Math.PI / 2), gold); collar.position.y = -.43; orb.add(collar);
const flakeGeo = new T.BufferGeometry(), FP = [];
for (let i = 0; i < 70; i++) { const v = V3(R(-1, 1), R(-1, 1), R(-1, 1)).clampLength(0, 1).multiplyScalar(.44); FP.push(v.x, v.y, v.z); }
flakeGeo.setAttribute('position', new T.Float32BufferAttribute(FP, 3));
const flakes = new T.Points(flakeGeo, new T.PointsMaterial({ size: .025, color: 0xffffff, map: glowTex, transparent: true, depthWrite: false })); orb.add(flakes);
const crystals = new T.InstancedMesh(new T.OctahedronGeometry(.06).scale(.7, 1.5, .7),
  new T.MeshStandardMaterial({ color: col('#cde8ff'), emissive: col('#5b8fd0'), metalness: .3, roughness: .12, flatShading: true }), 6);
crystals.frustumCulled = false; scene.add(crystals);

/* Garden: benches, stone paths, shrubs, candy canes */
const bench = merge([...[0, 1, 2].map(i => [BOX, WOOD, [0, .36, -.11 + i * .12], [1.05, .045, .1]]),
  ...[0, 1].map(i => [BOX, WOOD, [0, .56 + i * .15, -.2 - i * .02], [1.05, .1, .035], [-.14, 0, 0]]),
  ...[-.5, .5].flatMap(x => [[BOX, GLD, [x, .18, .13], [.05, .36, .05]], [BOX, GLD, [x, .38, -.2], [.05, .76, .05], [-.08, 0, 0]],
    [ARC, GLD, [x, .43, 0], [.14, .13, .2], [0, Math.PI / 2, 0]]]),
  [BALL, WHITE, [0, .8, -.22], [.54, .045, .055]], [BALL, WHITE, [-.28, .39, .02], [.22, .045, .15]], [BOX, PINK, [.25, .41, -.02], [.24, .06, .22]]]);
put(bench, BENCHES.map(([x, z]) => [x, ground(x, z), z, x < pathX(z) ? Math.PI / 2 : -Math.PI / 2]));

const stoneMat = textured(new T.MeshLambertMaterial(), SURF.rock), stones = [];
for (let z = 6; z > -9.4; z -= .42) stones.push([pathX(z) + R(-.28, -.12), z], [pathX(z - .2) + R(.12, .28), z - .2]);
BENCHES.forEach(([x, z]) => { for (let i = 1; i < 5; i++) stones.push([lerp(pathX(z), x, i / 5.5), z + R(-.08, .08)]); });
const tones7 = ['#c9b3c6', '#b7a6c4', '#ddc7cf'].map(col);
instances(new T.CylinderGeometry(1, 1.12, 1, 7), stoneMat, stones.length, (d, c, i) => {
  const [x, z] = stones[i]; d.position.set(x, ground(x, z) + .012, z); d.rotation.set(0, R(0, 6), 0);
  d.scale.set(R(.13, .21), .03, R(.11, .18)); c.copy(tones7[i % 3]);
}).receiveShadow = true;

const holly = [[BALL, '#2f5c48', [0, .2, 0], [.22, .2, .22]]];
for (let i = 0; i < 46; i++) {
  const y = R(.05, .95), a = i * 2.4, r = Math.sqrt(1 - y * y) * .3;
  holly.push([CONE, i % 3 ? GRN : '#5c8d70', [Math.cos(a) * r, y * .42 + .03, Math.sin(a) * r], [.055, .14, .018], [R(-1, 1), -a, R(-1, 1)]]);
  if (i % 5 === 0) holly.push([BALL, '#c73e66', [Math.cos(a) * r * 1.12, y * .45 + .05, Math.sin(a) * r * 1.12], [.028, .028, .028]]);
}
holly.push([BALL, WHITE, [0, .45, 0], [.2, .065, .2]]);
const topiary = [[CUP, BERRY, [0, .09, 0], [.17, .18, .17]], [HOOP, GLD, [0, .18, 0], [.17, .17, .1], flat]];
[0, 1, 2].forEach(i => topiary.push([CONE, GRN, [0, .34 + i * .17, 0], [.23 - i * .05, .28, .23 - i * .05]],
  [HOOP, WHITE, [0, .24 + i * .17, 0], [.19 - i * .045, .19 - i * .045, .14], flat], [BALL, i % 2 ? PINK : GLD, [.13 - i * .03, .3 + i * .17, .12 - i * .025], [.032, .032, .032]]));
topiary.push([starGeo, '#ffd98a', [0, .85, 0], [.07, .07, .2]]);
[holly, topiary].forEach((parts, t) => put(merge(parts),
  SHRUBS.filter((p, i) => i % 2 === t).map(([x, z]) => [x, ground(x, z) - .02, z, R(0, 6), R(.85, 1.2)])));

const cane = [[CYL, WHITE, [0, .2, 0], [.022, .4, .022]], [ARC, BERRY, [.06, .4, 0], [.06, .06, .17]]];
for (let i = 0; i < 4; i++) cane.push([HOOP, BERRY, [0, .08 + i * .09, 0], [.024, .024, .06], [1.25, 0, 0]]);
put(merge(cane), Array.from({ length: 16 }, (_, i) => {
  const z = 4.6 - i * .85, x = pathX(z) + (i % 2 ? .52 : -.52); return [x, ground(x, z) - .03, z, R(-3, 3), R(.7, 1)];
}));

const cdummy = new T.Object3D();
function gather(dt, t) {
  globePulse = Math.max(0, globePulse - dt * .5);
  const glowUp = (visit ? .5 : 0) + warmth * .4 + globePulse, bob = Math.sin(t * 1.3) * .035;
  orb.position.y = bigHead.y + bob; big.position.y = CY + .97 + bob; aura.position.y = orb.position.y;
  flakes.rotation.y = t * (.3 + globePulse * 3); flakes.rotation.x = Math.sin(t * .4) * .3;
  crystals.material.emissiveIntensity = .7 + glowUp + .2 * Math.sin(t * 3);
  for (let i = 0; i < 6; i++) {
    const a = t * (.35 + globePulse * 2) + i / 6 * 6.283;
    cdummy.position.set(CX + Math.cos(a) * .72, bigHead.y + Math.sin(a * 2 + t) * .13, CZ + Math.sin(a) * .72);
    cdummy.rotation.y = t + i; cdummy.updateMatrix(); crystals.setMatrixAt(i, cdummy.matrix);
  }
  crystals.instanceMatrix.needsUpdate = true;
  hangs.forEach((h, k) => {
    h.at3.forEach((p, i) => {
      cdummy.position.copy(p); cdummy.rotation.set(0, 0, Math.sin(t * 1.4 + i * 2 + k) * .09); cdummy.updateMatrix(); h.mesh.setMatrixAt(i, cdummy.matrix);
    });
    cdummy.rotation.set(0, 0, 0); h.mesh.instanceMatrix.needsUpdate = true;
  });
  flames.forEach((h, i) => {
    const f = 1 + .11 * Math.sin(t * 8 + i * 4) + .07 * Math.sin(t * 19 + i);
    h.material.opacity = (.42 + .3 * sky.uN.value) * f;
    panesGlow.setColorAt(i, tint.set(0xffc672).multiplyScalar(f));
  });
  panesGlow.instanceColor.needsUpdate = true;
  gifts.forEach(q => {
    if (q.age > 4) return;
    q.age += dt;
    const open = clamp(q.age * 3, 0, 1) * clamp((3.6 - q.age) * 2, 0, 1);
    q.lid.position.set(-.1 * open, .26 + .32 * open, 0); q.lid.rotation.z = .8 * open;
    if (q !== lastGift) return;
    surprise.visible = open > .05; surprise.position.copy(q.g.position); surprise.position.y += .25 + Math.min(q.age, 1.5) * .35;
    surprise.scale.setScalar(.11 * open); surprise.rotation.y = q.age * 4;
  });
}

/* ========== Animation loop ========== */
const clock = new T.Clock(), next = new T.Vector3();
let t = 0, mobileFrameAccumulator = 0;
renderer.setAnimationLoop(() => {
  let frameDelta = clock.getDelta();
  if (MOBILE) {
    mobileFrameAccumulator += frameDelta;
    if (mobileFrameAccumulator < 1 / 30) return;
    frameDelta = mobileFrameAccumulator;
    mobileFrameAccumulator = 0;
  }
  const dt = Math.min(frameDelta, .05);
  t += dt; wind.uT.value = t;
  const g = wind.uG.value, gd = wind.uD.value;
  g.z *= Math.exp(-dt * 1.6);

  const cp = Math.cos(view.pitch);
  camera.position.set(Math.sin(view.yaw) * cp, Math.sin(view.pitch), Math.cos(view.yaw) * cp)
    .multiplyScalar(view.dist).add(target);
  camera.position.y = Math.max(camera.position.y, ground(camera.position.x, camera.position.z) + .5);
  camera.lookAt(target);

  flowers.forEach(f => {
    const d = Math.hypot(f.x - g.x, f.z - g.y);
    if (d < 1.8 && g.z > .01) {
      const k = g.z * (1 - d / 1.8) * 12 * dt;
      f.vx += gd.x * k; f.vz += gd.y * k;
    }
    f.vx += (-22 * f.bx - 2.4 * f.vx) * dt; f.vz += (-22 * f.bz - 2.4 * f.vz) * dt;   // spring stem
    f.bx += f.vx * dt; f.bz += f.vz * dt;
    const sway = (.04 * Math.sin(t * 1.5 + f.x * .9 + f.z * .7) + .012 * Math.sin(t * 3.1 + f.ph)) * (1 + wind.uS.value * 2) + wind.uS.value * .06;
    f.m.rotation.set(f.bz + sway * .5, f.yaw, -(f.bx + sway));
    if (f.cur < f.goal) {
      f.cur = Math.min(1, f.cur + dt * .45);
      f.m.morphTargetInfluences[0] = f.cur * f.cur * (3 - 2 * f.cur);
    }
  });

  butterflies.forEach(b => {
    flight(b, t, b.g.position);
    b.g.lookAt(flight(b, t + .1, next));
    const flap = Math.sin(t * 13 + b.ph) * 1.05 + .25;
    b.wings[0].rotation.z = flap; b.wings[1].rotation.z = -flap;
  });
  updatePetals(dt, t);
  winter(dt, t);
  wishUpdate(dt, t);
  life(dt, t);
  gather(dt, t);
  renderer.render(scene, camera);
});
})();

function updateDate() {
    const dateElement = document.getElementById("date-display");

    if (!dateElement) return;

    const now = new Date();

    dateElement.textContent = now.toLocaleDateString("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric"
    });
}

updateDate();