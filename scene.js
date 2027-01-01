/* Process Pending: the three.js layer.
   One fixed canvas sits behind the page. World units are CSS pixels, so every
   3D object can be parked on a DOM element ("anchor") and stay there on scroll.
   site.js owns the scroll loop and calls update() once per frame. */
import * as T from '/vendor/three.min.js';

const LIME = '#a6ff00';
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

/* ---------- shared GLSL ---------- */
const NOISE = /* glsl */`
vec3 pp289(vec3 x){return x-floor(x*(1./289.))*289.;} vec4 pp289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 ppPerm(vec4 x){return pp289(((x*34.)+1.)*x);}
float snoise(vec3 v){
  const vec2 C=vec2(1./6.,1./3.); const vec4 D=vec4(0.,.5,1.,2.);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy; i=pp289(i);
  vec4 p=ppPerm(ppPerm(ppPerm(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
  float n_=.142857142857; vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.*floor(p*ns.z*ns.z); vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.+1.; vec4 s1=floor(b1)*2.+1.; vec4 sh=-step(h,vec4(0.));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=1.79284291400159-.85373472095314*vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.); m=m*m;
  return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
float contour(float f,float w){ float g=abs(fract(f)-.5); return 1.-smoothstep(0.,fwidth(f)*w,.5-g); }
`;
/* The lime band: both edges are a wide downward chevron. */
const BAND = /* glsl */`
uniform vec2 uRes; uniform vec2 uBand; uniform float uAmp;
float bandMask(vec2 frag){
  float y=uRes.y-frag.y; float v=(1.-abs(frag.x/uRes.x*2.-1.))*uAmp;
  return smoothstep(-1.,1.,y-uBand.x-v)*smoothstep(-1.,1.,uBand.y+v-y);
}`;
const SCREEN_VERT = `void main(){gl_Position=vec4(position.xy,0.,1.);}`;

/* ---------- geometry helpers ---------- */
/* Outline of a fat polyline with round caps and joins. */
function strokeShape(pts, r) {
  const out = [];
  const arc = (c, from, delta) => {
    const n = Math.max(2, Math.ceil(Math.abs(delta) / .16));
    for (let i = 0; i <= n; i++) { const a = from + delta * i / n; out.push(new T.Vector2(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r)); }
  };
  const side = P => {
    const d = P.slice(1).map((p, i) => p.clone().sub(P[i]).normalize());
    const n = d.map(v => new T.Vector2(-v.y, v.x));
    out.push(P[0].clone().addScaledVector(n[0], r));
    for (let i = 1; i < P.length - 1; i++) {
      const a = n[i - 1], b = n[i], cross = d[i - 1].x * d[i].y - d[i - 1].y * d[i].x;
      if (cross > 0) { const m = a.clone().add(b).normalize(); out.push(P[i].clone().addScaledVector(m, r / m.dot(a))); }
      else arc(P[i], Math.atan2(a.y, a.x), -Math.acos(clamp(a.dot(b), -1, 1)));
    }
    const e = n[n.length - 1];
    arc(P[P.length - 1], Math.atan2(e.y, e.x), -Math.PI);
  };
  const V = pts.map(p => new T.Vector2(p[0], p[1]));
  side(V); side(V.slice().reverse());
  return new T.Shape(out.filter((p, i) => !i || p.distanceTo(out[i - 1]) > 1e-5));
}
function extrude(shape, depth, bevel, fine = true) {
  const g = new T.ExtrudeGeometry(shape, {
    depth: depth - bevel * 2, curveSegments: fine ? 28 : 16, steps: 1,
    bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: fine ? 6 : 2
  });
  g.translate(0, 0, -(depth - bevel * 2) / 2);
  return fine ? T.toCreasedNormals(g, .7) : g;
}
const chevronShape = x => strokeShape([[(14 + x - 29) / 37, 12 / 37], [(26 + x - 29) / 37, 0], [(14 + x - 29) / 37, -12 / 37]], 3.5 / 37);
const cornerShape = () => strokeShape([[-.4, -.4], [-.4, .4], [.4, .4]], .1);
function roundRect(x, y, w, h, r, S = T.Shape) {
  const s = new S();
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
const hole = (x, y, r) => { const p = new T.Path(); p.absarc(x, y, r, 0, TAU, true); return p; };

/* ---------- particle shapes, all inside a -0.5..0.5 box ---------- */
function gearParts() {
  const g = new T.Shape(), teeth = 9;
  for (let i = 0; i < teeth; i++) {
    const a = i / teeth * TAU, s = TAU / teeth;
    [[.00, .385], [.14, .385], [.22, .49], [.46, .49], [.54, .385], [1, .385]].forEach(([f, r], k) => {
      const t = a + f * s; (i || k) ? g.lineTo(Math.cos(t) * r, Math.sin(t) * r) : g.moveTo(Math.cos(t) * r, Math.sin(t) * r);
    });
  }
  g.holes.push(hole(0, 0, .265));
  const star = new T.Shape(); star.moveTo(0, .215);
  [[.215, 0], [0, -.215], [-.215, 0], [0, .215]].forEach(([x, y]) => star.quadraticCurveTo(.025 * Math.sign(x || y), .025 * Math.sign(y || -x), x, y));
  return [[g, .17, 0], [star, .12, .1]];
}
function bubbleParts() {
  const bubble = (x, y, w, h, r, tail) => {
    const s = new T.Shape();
    s.moveTo(x + r, y + h); s.lineTo(x + w - r, y + h); s.quadraticCurveTo(x + w, y + h, x + w, y + h - r);
    s.lineTo(x + w, y + r); s.quadraticCurveTo(x + w, y, x + w - r, y);
    if (tail > 0) { s.lineTo(x + w - r, y - .1); s.lineTo(x + w - r - .12, y); }
    else { s.lineTo(x + r + .12, y); s.lineTo(x + r, y - .1); s.lineTo(x + r, y); }
    s.lineTo(x + r, y); s.quadraticCurveTo(x, y, x, y + r); s.lineTo(x, y + h - r); s.quadraticCurveTo(x, y + h, x + r, y + h);
    return s;
  };
  const a = bubble(-.5, -.02, .68, .42, .11, -1), b = bubble(-.04, -.34, .54, .33, .1, 1);
  [-.3, -.16, -.02].forEach(x => a.holes.push(hole(x, .19, .054)));
  return [[a, .12, -.1], [b, .12, .14]];
}
function padParts() {
  const s = new T.Shape();
  s.moveTo(-.22, .25); s.lineTo(.22, .25);
  s.bezierCurveTo(.36, .28, .42, .21, .45, .05); s.bezierCurveTo(.49, -.12, .53, -.31, .42, -.34);
  s.bezierCurveTo(.34, -.37, .28, -.26, .2, -.14); s.lineTo(-.2, -.14);
  s.bezierCurveTo(-.28, -.26, -.34, -.37, -.42, -.34); s.bezierCurveTo(-.53, -.31, -.49, -.12, -.45, .05);
  s.bezierCurveTo(-.42, .21, -.36, .28, -.22, .25);
  const d = new T.Path(), cx = -.22, cy = .07, L = .092, w = .031;
  [[-w, L], [w, L], [w, w], [L, w], [L, -w], [w, -w], [w, -L], [-w, -L], [-w, -w], [-L, -w], [-L, w], [-w, w]]
    .forEach(([x, y], i) => i ? d.lineTo(cx + x, cy + y) : d.moveTo(cx + x, cy + y));
  d.closePath(); s.holes.push(d);
  [[0, .07], [.07, 0], [0, -.07], [-.07, 0]].forEach(([x, y]) => s.holes.push(hole(.22 + x, .07 + y, .029)));
  return [[s, .15, 0]];
}
const chevronParts = () => [[chevronShape(0), .2, 0], [chevronShape(18), .2, 0]];

/* Area-weighted surface sampling of extruded parts. */
function sampleParts(parts, count) {
  const tris = [], cdf = []; let total = 0;
  for (const [shape, depth, z] of parts) {
    const g = extrude(shape, depth, 0, false), p = (g.index ? g.toNonIndexed() : g).attributes.position.array;
    for (let i = 0; i < p.length; i += 9) {
      const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2], vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
      const a = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      if (!(a > 0)) continue;
      total += a; cdf.push(total); tris.push([p[i], p[i + 1], p[i + 2] + z, ux, uy, uz, vx, vy, vz]);
    }
  }
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = Math.random() * total; let lo = 0, hi = cdf.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; cdf[m] < r ? lo = m + 1 : hi = m; }
    const t = tris[lo]; let u = Math.random(), v = Math.random(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
    for (let k = 0; k < 3; k++) out[i * 3 + k] = t[k] + t[3 + k] * u + t[6 + k] * v;
  }
  return new T.BufferAttribute(out, 3);
}
/* Capture brackets: four corners plus a faint dashed edge. */
function frameShape(count) {
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const sx = i & 1 ? 1 : -1, sy = i & 2 ? 1 : -1, j = () => (Math.random() - .5) * .014, corner = Math.random() < .72;
    let x, y; const along = corner ? Math.random() * .17 : Math.floor(Math.random() * 13) / 13 * .5 + Math.random() * .016;
    if (Math.random() < .5) { x = sx * (.5 - along); y = sy * .5; } else { x = sx * .5; y = sy * (.5 - along * (corner ? 1.4 : 1)); }
    out.set([x + j(), y + j() * 1.5, (Math.random() - .5) * (corner ? .09 : .015)], i * 3);
  }
  return new T.BufferAttribute(out, 3);
}
function fieldShape(count) {
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) out.set([(Math.random() - .5) * 1.5, (Math.random() - .5) * 1.5, (Math.random() - .5) * .8], i * 3);
  return new T.BufferAttribute(out, 3);
}

/* ======================================================================= */
export function createScene({ canvas, page, reduced }) {
  const small = innerWidth < 760;
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = T.NeutralToneMapping;
  renderer.autoClear = false;
  let dpr = Math.min(devicePixelRatio || 1, small ? 1.5 : 1.75);

  const scene = new T.Scene(), camera = new T.PerspectiveCamera(32, 1, 10, 9000);
  let W = 1, H = 1;

  /* Studio reflections for the glossy lime: a dark room with strip lights. */
  {
    const room = new T.Scene(), g = new T.BoxGeometry();
    const add = (c, p, s, side) => { const m = new T.Mesh(g, new T.MeshBasicMaterial({ color: new T.Color(c, c, c * 1.02), ...(side ? { side } : {}) })); m.position.set(...p); m.scale.set(...s); room.add(m); };
    add(.16, [0, 0, 0], [20, 20, 20], T.BackSide);
    add(9, [0, 8, 2], [9, .3, 3]); add(5, [-8, 2, 3], [.3, 9, 2]); add(6, [8, 1, 5], [.3, 7, 1]); add(2.5, [0, -3, 9], [12, 1.2, .2]); add(3, [3, 5, 8], [3, 3, .2]);
    const pm = new T.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(room, .03).texture; pm.dispose();
  }

  const shared = {
    uTime: { value: 0 }, uRes: { value: new T.Vector2() }, uBand: { value: new T.Vector2(-9e4, -9e4) }, uAmp: { value: 0 },
    uTrail: { value: null }, uScroll: { value: 0 }, uDpr: { value: dpr }
  };

  /* ---------- fullscreen passes ---------- */
  const tri = new T.BufferGeometry();
  tri.setAttribute('position', new T.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const passScene = new T.Scene(), passCam = new T.OrthographicCamera(), passMesh = new T.Mesh(tri);
  passMesh.frustumCulled = false; passScene.add(passMesh);
  const pass = (mat, target) => { passMesh.material = mat; renderer.setRenderTarget(target); renderer.render(passScene, passCam); renderer.setRenderTarget(null); };

  const rt = () => new T.WebGLRenderTarget(256, 256, { type: T.HalfFloatType, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false });
  let trailA = rt(), trailB = rt();
  const trailMat = new T.ShaderMaterial({
    depthTest: false, depthWrite: false, vertexShader: SCREEN_VERT,
    uniforms: { uPrev: { value: null }, uSize: { value: new T.Vector2(256, 256) }, uA: { value: new T.Vector2() }, uB: { value: new T.Vector2() }, uAspect: { value: 1 }, uR: { value: .1 }, uInk: { value: 0 }, uFade: { value: .97 }, uTime: shared.uTime },
    fragmentShader: /* glsl */`
      uniform sampler2D uPrev; uniform vec2 uSize,uA,uB; uniform float uAspect,uR,uInk,uFade,uTime;
      void main(){
        vec2 uv=gl_FragCoord.xy/uSize;
        vec2 flow=vec2(sin(uv.y*11.+uTime*.9)+sin(uv.y*23.-uTime),cos(uv.x*10.-uTime*.8)+cos(uv.x*19.+uTime))*.0011;
        float prev=max(0.,texture2D(uPrev,uv+flow).r*uFade-.0015);
        vec2 k=vec2(uAspect,1.),a=uA*k,b=uB*k,p=uv*k,ab=b-a;
        float h=clamp(dot(p-a,ab)/max(dot(ab,ab),1e-6),0.,1.); float d=length(p-a-ab*h);
        gl_FragColor=vec4(max(prev,exp(-d*d/(uR*uR))*uInk),0.,0.,1.);
      }`
  });

  const bgMat = new T.ShaderMaterial({
    depthTest: false, depthWrite: false, vertexShader: SCREEN_VERT,
    uniforms: { uTime: shared.uTime, uRes: shared.uRes, uBand: shared.uBand, uAmp: shared.uAmp, uTrail: shared.uTrail, uScroll: shared.uScroll, uDpr: shared.uDpr },
    fragmentShader: NOISE + BAND + /* glsl */`
      uniform sampler2D uTrail; uniform float uTime,uScroll,uDpr;
      void main(){
        vec2 px=gl_FragCoord.xy/uDpr; float trail=texture2D(uTrail,gl_FragCoord.xy/uRes).r;
        vec2 p=vec2(px.x,px.y-uScroll*.55)*.00105;
        float n=snoise(vec3(p,uTime*.022))+.35*snoise(vec3(p*2.1+4.,uTime*.03));
        n+=trail*.2;
        float line=contour(n*3.2,1.5), band=bandMask(gl_FragCoord.xy);
        vec3 dark=vec3(.082,.094,.098), lime=vec3(.651,1.,0.);
        vec3 a=mix(dark,vec3(.165,.192,.2),line);
        a=mix(a,lime,line*smoothstep(.06,.75,trail)*.9);
        vec3 b=mix(lime,vec3(.54,.84,0.),line); b=mix(b,vec3(.09,.125,.035),line*smoothstep(.1,.8,trail));
        gl_FragColor=vec4(mix(a,b,band),1.);
      }`
  });

  /* ---------- lime object material: "pending" contours <-> "processed" gloss ---------- */
  function processMaterial() {
    const own = { uFill: { value: -.2 }, uDissolve: { value: 0 } };
    const m = new T.MeshPhysicalMaterial({ color: LIME, emissive: LIME, emissiveIntensity: .3, roughness: .3, metalness: 0, clearcoat: 1, clearcoatRoughness: .06, envMapIntensity: 1.1 });
    m.userData = own;
    m.customProgramCacheKey = () => 'pp-process';
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, own, { uTime: shared.uTime, uRes: shared.uRes, uTrail: shared.uTrail });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPP=position;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vPP; uniform float uFill,uDissolve,uTime; uniform vec2 uRes; uniform sampler2D uTrail;\n${NOISE}`)
        .replace('#include <dithering_fragment>', /* glsl */`#include <dithering_fragment>
          float ppN=snoise(vPP*6.+vec3(0.,0.,uTime*.15));
          float ppD=snoise(vPP*9.)*.5+.5;
          if(ppD<uDissolve*1.08-.04) discard;
          float ppTrail=texture2D(uTrail,gl_FragCoord.xy/uRes).r+ppN*.09;
          float ppReveal=smoothstep(.36,.42,ppTrail);
          float ppX=vPP.x+.5+ppN*.045;
          float ppFilled=1.-smoothstep(uFill-.008,uFill+.008,ppX);
          float ppDone=ppFilled*(1.-ppReveal);
          float ppLine=contour(snoise(vPP*2.6+vec3(3.,1.,uTime*.06))*5.,1.6);
          float ppRim=pow(1.-abs(dot(normalize(normal),normalize(vViewPosition))),2.5);
          vec3 ppLime=vec3(.651,1.,0.);
          vec3 ppPend=mix(vec3(.105,.125,.13),ppLime,clamp(ppLine*.95+ppRim*.45,0.,1.));
          float ppEdge=(1.-smoothstep(.0,.035,abs(ppX-uFill)))+(1.-smoothstep(0.,.035,abs(ppTrail-.39)));
          ppEdge+=uDissolve>.001?1.-smoothstep(0.,.05,ppD-(uDissolve*1.08-.04)):0.;
          gl_FragColor.rgb=mix(mix(ppPend,gl_FragColor.rgb,ppDone),vec3(.93,1.,.72),clamp(ppEdge,0.,1.));`);
    };
    return m;
  }

  /* ---------- particles ---------- */
  const COUNT = small ? 11000 : 26000;
  const build = {
    chevron: () => sampleParts(chevronParts(), COUNT), gear: () => sampleParts(gearParts(), COUNT), bubbles: () => sampleParts(bubbleParts(), COUNT),
    pad: () => sampleParts(padParts(), COUNT), frame: () => frameShape(COUNT), field: () => fieldShape(COUNT)
  };
  const shapes = {}; const shape = n => shapes[n] ||= build[n]();
  const rand = new Float32Array(COUNT * 3); for (let i = 0; i < rand.length; i++) rand[i] = Math.random();
  const pGeo = new T.BufferGeometry();
  const randAttr = new T.BufferAttribute(rand, 3);
  pGeo.setAttribute('position', randAttr); // three.js reads the draw count from 'position'
  pGeo.setAttribute('aRand', randAttr);
  const pU = {
    ...shared, uMix: { value: 0 }, uAlpha: { value: 0 }, uMouse: { value: new T.Vector2(-9e3, -9e3) }, uBurst: { value: 200 }, uPush: { value: 0 }, uFine: { value: small ? .72 : 1 }, uCam: { value: 1 },
    uPosA: { value: new T.Vector3() }, uPosB: { value: new T.Vector3() }, uSclA: { value: new T.Vector3() }, uSclB: { value: new T.Vector3() },
    uRotA: { value: new T.Matrix3() }, uRotB: { value: new T.Matrix3() }
  };
  const points = new T.Points(pGeo, new T.ShaderMaterial({
    uniforms: pU, transparent: true, depthWrite: false,
    vertexShader: /* glsl */`
      attribute vec3 aFrom,aTo,aRand; uniform float uMix,uTime,uBurst,uDpr,uCam,uPush,uFine; uniform vec2 uMouse; uniform vec3 uPosA,uPosB,uSclA,uSclB; uniform mat3 uRotA,uRotB;
      varying float vA;
      void main(){
        float m=smoothstep(0.,1.,clamp(uMix*1.5-aRand.x*.5,0.,1.));
        vec3 p=mix(uRotA*(aFrom*uSclA)+uPosA,uRotB*(aTo*uSclB)+uPosB,m);
        float b=sin(3.14159*m); vec3 q=p*.0042; float t=uTime*.35;
        vec3 w=vec3(sin(q.y*1.7+t+aRand.y*2.)+cos(q.z*2.3-t),sin(q.x*1.9-t+aRand.z*2.)+cos(q.y*1.3+t),sin(q.x*1.4+q.y+t)+cos(aRand.x*6.28+t));
        p+=w*b*uBurst*(.35+aRand.y);
        p+=vec3(sin(uTime*.9+aRand.x*40.),cos(uTime*.8+aRand.y*40.),sin(uTime+aRand.z*40.))*1.3*uFine*uFine;
        vec2 d=p.xy-uMouse; float k=exp(-dot(d,d)/16000.)*uPush; p.xy+=normalize(d+.001)*k*58.; p.z+=k*70.*aRand.z;
        vec4 mv=modelViewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv;
        gl_PointSize=uDpr*uFine*(1.5+1.9*aRand.y*aRand.y+b*.5)*uCam/max(1.,-mv.z); vA=.5+.5*aRand.z;
      }`,
    fragmentShader: BAND + /* glsl */`
      uniform float uAlpha; varying float vA;
      void main(){ float d=length(gl_PointCoord-.5); float a=(1.-smoothstep(.32,.5,d))*vA*uAlpha; if(a<.01) discard;
        gl_FragColor=vec4(mix(vec3(.651,1.,0.),vec3(.09,.125,.035),bandMask(gl_FragCoord.xy)),a); }`
  }));
  points.frustumCulled = false; points.renderOrder = 5; scene.add(points);

  /* ---------- solid objects ---------- */
  const solidMat = processMaterial(), solid = new T.Group(); scene.add(solid);
  const cornerGeo = extrude(cornerShape(), .2, .045);
  const spin = [0, -Math.PI / 2, Math.PI / 2, Math.PI]; // tl tr bl br
  const SIGN = [[-1, 1], [1, 1], [-1, -1], [1, -1]];
  if (page === 'home') [0, 18].forEach(x => solid.add(new T.Mesh(extrude(chevronShape(x), .22, .045), solidMat)));
  else SIGN.forEach((_, i) => { const m = new T.Mesh(cornerGeo, solidMat); m.rotation.z = spin[i]; solid.add(m); });

  const stack = page === 'product' ? buildStack() : null;

  /* Exploded capture / markup / export model for the product page. */
  function buildStack() {
    const g = new T.Group(); scene.add(g); g.visible = false;
    const c = document.createElement('canvas'); c.width = 1600; c.height = 1000; const x = c.getContext('2d');
    const font = (w, s) => x.font = `${w} ${s}px Archivo, system-ui, sans-serif`;
    const bar = (a, b, w, h, r, f) => { x.fillStyle = f; x.beginPath(); x.roundRect(a, b, w, h, r); x.fill(); };
    const paint = () => {
      x.fillStyle = '#f0f3f4'; x.fillRect(0, 0, 1600, 1000); x.fillStyle = '#d7dfe1'; x.fillRect(0, 0, 1600, 86);
      x.fillStyle = '#253033'; font(650, 32); x.fillText('Project overview', 40, 55);
      x.fillStyle = '#e0e7e8'; x.fillRect(0, 86, 360, 914);
      [220, 260, 190, 240].forEach((w, i) => bar(40, 150 + i * 62, w, 22, 11, '#afbdc0'));
      x.fillStyle = '#53676c'; font(500, 30); x.fillText('Workspace / Overview', 440, 180);
      x.fillStyle = '#253033'; font(850, 84); x.fillText('Make ideas happen.', 438, 345);
      [.45, .8, .6, .92, .5, .74, .64, .88].forEach((h, i) => bar(440 + i * 116, 740 - h * 320, 82, h * 320, 10, '#6a9a72'));
      [900, 760, 560].forEach((w, i) => bar(440, 815 + i * 50, w, 20, 10, '#afbdc0'));
    };
    paint();
    const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 8;
    document.fonts?.load('850 84px Archivo').then(() => { paint(); tex.needsUpdate = true; });
    const AR = .625, R = { x: .255, y: .21, w: .68, h: .565 }; // captured region, fractions from top-left
    const card = (w, h, r, uv, depth) => {
      const face = new T.ShapeGeometry(roundRect(-w / 2, -h / 2, w, h, r), 8), p = face.attributes.position, u = face.attributes.uv;
      for (let i = 0; i < p.count; i++) u.setXY(i, uv.x + (p.getX(i) / w + .5) * uv.w, 1 - (uv.y + (.5 - p.getY(i) / h) * uv.h));
      const o = new T.Group(), f = new T.Mesh(face, new T.MeshBasicMaterial({ map: tex, toneMapped: false })); f.position.z = depth / 2 + .0012;
      const back = new T.Mesh(extrude(roundRect(-w / 2 - .006, -h / 2 - .006, w + .012, h + .012, r + .006), depth, .004), new T.MeshPhysicalMaterial({ color: '#39434a', roughness: .35, clearcoat: .6 }));
      o.add(back, f); o.face = f; return o;
    };
    const slab = card(1, AR, .024, { x: 0, y: 0, w: 1, h: 1 }, .024); g.add(slab);
    const rw = R.w, rh = R.h * AR, rx = R.x + R.w / 2 - .5, ry = .5 * AR - (R.y + R.h / 2) * AR;
    const cards = [2, 1, 0].map(() => { const k = card(rw, rh, .016, R, .014); g.add(k); return k; }).reverse();
    const label = t => {
      const d = document.createElement('canvas'); d.width = 256; d.height = 112; const q = d.getContext('2d'), tx = new T.CanvasTexture(d); tx.colorSpace = T.SRGBColorSpace;
      const draw = () => { q.fillStyle = LIME; q.fillRect(0, 0, 256, 112); q.fillStyle = '#172009'; q.font = '800 62px Archivo, system-ui'; q.textAlign = 'center'; q.fillText(t, 128, 78); tx.needsUpdate = true; };
      draw(); document.fonts?.load('800 62px Archivo').then(draw);
      const m = new T.Mesh(new T.PlaneGeometry(.13, .057), new T.MeshBasicMaterial({ map: tx, toneMapped: false })); m.position.set(rw / 2 - .085, rh / 2 - .05, .02); return m;
    };
    const chips = ['PNG', 'JPEG', 'HEIC'].map((t, i) => { const m = label(t); cards[i].add(m); return m; });
    const mat = processMaterial(); mat.userData.uFill.value = 2;
    const corners = SIGN.map((s, i) => { const m = new T.Mesh(cornerGeo, mat); m.rotation.z = spin[i]; g.add(m); return m; });
    const marks = new T.Group(); cards[0].add(marks);
    const arrow = new T.Group(), red = new T.MeshPhysicalMaterial({ color: '#ff5a2b', roughness: .3, clearcoat: 1 });
    arrow.add(new T.Mesh(extrude(strokeShape([[-.1, -.1], [.1, .1]], .017), .03, .008), red), new T.Mesh(extrude(strokeShape([[-.03, .1], [.1, .1], [.1, -.03]], .017), .03, .008), red));
    arrow.position.set(.17, -.045, .1);
    const bar3 = new T.Mesh(extrude(roundRect(-.2, -.037, .4, .074, .008), .024, .006), new T.MeshPhysicalMaterial({ color: '#0e1112', roughness: .25, clearcoat: 1 })); bar3.position.set(.005, rh * .285, .022);
    const glow = new T.Mesh(new T.PlaneGeometry(.2, .16), new T.MeshBasicMaterial({ color: LIME, transparent: true, opacity: .5, toneMapped: false })); glow.position.set(-.2, -.09, .03);
    marks.add(arrow, bar3, glow);

    return {
      group: g,
      pose(a, p, mx, my, t) { // p: 0..3 across capture, markup, export
        const cap = smooth(.1, .8, p), mk = smooth(1.05, 1.75, p), ex = smooth(2.05, 2.8, p), fit = Math.min(a.w, a.h * 1.25) * .94 * (W < 760 ? 1 - .2 * ex : 1);
        g.position.set(a.x, a.y, 0); g.scale.setScalar(fit);
        g.rotation.set(-.34 + .1 * ex - my * .1, .5 - .18 * mk - .5 * ex + mx * .18 + Math.sin(t * .5) * .03, .05 - .05 * ex);
        slab.position.z = -.06 * mk - .34 * ex; slab.face.material.color.setScalar(lerp(1, .3, cap));
        cards.forEach((k, i) => {
          k.visible = i === 0 || ex > .01;
          k.position.set(lerp(rx, 0, ex) + (i - 1) * .2 * ex, lerp(ry, 0, ex) + [-.07, .05, .17][i] * ex, .004 + .15 * cap + .05 * mk - i * .13 * ex + .06 * ex);
          k.rotation.z = (1 - i) * .05 * ex;
          chips[i].visible = ex > .02; chips[i].scale.setScalar(smooth(.35 + i * .15, .7 + i * .15, ex) || .001);
        });
        corners.forEach((m, i) => {
          const [sx, sy] = SIGN[i], o = lerp(.06, .025, cap) + ex * .3, s = .12 * (1 - ex);
          m.visible = ex < .98; m.scale.setScalar(Math.max(s, .001));
          m.position.set(lerp(0, rx, cap) + sx * (lerp(1, rw, cap) / 2 + o - s * .42), lerp(0, ry, cap) + sy * (lerp(AR, rh, cap) / 2 + o - s * .42), .03 + .17 * cap + .05 * mk);
        });
        const pop = (m, a0, b0) => { const v = smooth(a0, b0, mk); m.visible = v > .01; return v; };
        const g1 = pop(glow, 0, .45); glow.scale.set(Math.max(g1, .001), 1, 1); glow.position.x = -.2 - .1 * (1 - g1);
        const b1 = pop(bar3, .25, .7); bar3.scale.x = Math.max(b1, .001); bar3.position.z = .022;
        const r1 = pop(arrow, .5, 1); arrow.scale.setScalar(Math.max(r1, .001)); arrow.position.z = (.1 + .25 * (1 - r1)) * (1 - ex * .6);
      }
    };
  }

  /* ---------- pointer ---------- */
  const ptr = { x: .5, y: .5, lx: .5, ly: .5, ink: 0, last: -1e9, px: -9e3, py: -9e3, sx: 0, sy: 0 };
  const now = () => performance.now() / 1000;
  addEventListener('pointermove', e => {
    if (reduced) return;
    const t = now(); ptr.x = e.clientX / W; ptr.y = 1 - e.clientY / H;
    if (t - ptr.last > .3) { ptr.lx = ptr.x; ptr.ly = ptr.y; }
    ptr.last = t; ptr.px = e.clientX - W / 2; ptr.py = H / 2 - e.clientY;
  }, { passive: true });
  document.addEventListener('pointerleave', () => { ptr.px = ptr.py = -9e3; });

  /* ---------- sizing ---------- */
  function resize() {
    W = canvas.clientWidth || innerWidth; H = canvas.clientHeight || innerHeight;
    renderer.setPixelRatio(dpr); renderer.setSize(W, H, false);
    camera.aspect = W / H; camera.position.z = H / 2 / Math.tan(camera.fov * Math.PI / 360); camera.updateProjectionMatrix();
    renderer.getDrawingBufferSize(shared.uRes.value); shared.uDpr.value = dpr; pU.uCam.value = camera.position.z;
    const tw = Math.max(96, Math.round(W / 5)), th = Math.max(96, Math.round(H / 5));
    trailA.setSize(tw, th); trailB.setSize(tw, th); trailMat.uniforms.uSize.value.set(tw, th); trailMat.uniforms.uAspect.value = W / H;
  }
  resize();
  /* Draw the card model once while the canvas is still hidden, so its first appearance does not stall. */
  if (stack) { stack.group.visible = true; [1.9, 2.5].forEach(p => { stack.pose({ x: 0, y: 0, w: W * .5, h: H * .5 }, p, 0, 0, 0); renderer.render(scene, camera); }); stack.group.visible = false; renderer.clear(); }

  const world = r => ({ x: r.left + r.width / 2 - W / 2, y: H / 2 - r.top - r.height / 2, w: r.width, h: r.height });
  const m4 = new T.Matrix4(), eu = new T.Euler();
  const rot = (u, x, y, z) => u.value.setFromMatrix4(m4.makeRotationFromEuler(eu.set(x, y, z)));
  let prevFrom, prevTo, start = null, slow = 0, frames = 0;

  /* s: {y, sy, hero, stages:[{shape,rect,from,to,...}], band, pin} from site.js */
  function update(s, dt) {
    const t = shared.uTime.value = reduced ? 14 : shared.uTime.value + dt;
    start ??= t; const age = t - start;
    shared.uScroll.value = s.y;
    shared.uBand.value.set(s.band ? (s.band.top - s.band.amp) * dpr : -9e4, s.band ? s.band.bottom * dpr : -9e4); shared.uAmp.value = s.band ? s.band.amp * dpr : 0;
    ptr.sx = lerp(ptr.sx, clamp(ptr.x * 2 - 1, -1, 1), 1 - Math.exp(-dt * 4)); ptr.sy = lerp(ptr.sy, clamp(ptr.y * 2 - 1, -1, 1), 1 - Math.exp(-dt * 4));
    const mx = reduced ? 0 : ptr.sx, my = reduced ? 0 : ptr.sy;

    /* Cursor trail. With no cursor (touch, or idle) a ghost stroke demonstrates it on the hero. */
    if (!reduced) {
      const tu = trailMat.uniforms, idle = now() - ptr.last; let ink = idle < .12 ? 1 : 0, nx = ptr.x, ny = ptr.y;
      if (idle > 3 && s.hero < .15 && age > 3.2) {
        const a = world(s.stages[0].rect), c = (age % 7) / 2.6; ink = c < 1 ? Math.sin(Math.PI * c) * .95 : 0;
        nx = (a.x + W / 2 + (c - .5) * a.w * 1.05) / W; ny = (a.y + H / 2 + Math.sin(c * 7) * a.h * .2) / H;
        if (c > 1 || c < .03) { ptr.lx = nx; ptr.ly = ny; }
      }
      tu.uA.value.set(ptr.lx, ptr.ly); tu.uB.value.set(nx, ny); ptr.lx = nx; ptr.ly = ny;
      tu.uInk.value = ink; tu.uR.value = small ? .075 : .1; tu.uFade.value = Math.pow(.972, dt * 60); tu.uPrev.value = trailA.texture;
      pass(trailMat, trailB); [trailA, trailB] = [trailB, trailA];
    }
    shared.uTrail.value = trailA.texture;

    /* Which two particle stages are we between? */
    const st = s.stages; let i = 0;
    while (i < st.length - 2 && s.sy > st[i + 1].from) i++;
    const A = st[i], B = st[Math.min(i + 1, st.length - 1)], mix = reduced ? 0 : clamp((s.sy - A.to) / Math.max(1, B.from - A.to));

    /* Hero object pose, shared by the solid mesh and its particle twin. */
    const out = smooth(0, 1, s.hero), a0 = world(st[0].rect), ease = 1 - Math.pow(1 - clamp(age / 1.5), 3), intro = reduced ? 1 : ease;
    const fit = Math.min(a0.w, a0.h * 1.15);
    const heroPose = { x: lerp(a0.x, 0, out), y: lerp(a0.y, 0, out), k: fit * (1 + out * .7) * lerp(.86, 1, intro), rx: .16 - my * .16 + out * .1, ry: -.5 + mx * .3 + out * .9 - (1 - intro) * .9 + Math.sin(t * .6) * .05, rz: 0 };

    const place = (stage, pos, scl, r, first) => {
      if (first && page === 'home') { pos.value.set(heroPose.x, heroPose.y, 0); scl.value.setScalar(heroPose.k); return rot(r, heroPose.rx, heroPose.ry, 0); }
      if (stage.shape === 'field') { pos.value.set(0, 0, -520); scl.value.set(W * 1.3, H * 1.3, 500); return rot(r, 0, mx * .05, 0); }
      const a = world(stage.rect);
      pos.value.set(a.x, a.y, 0);
      if (stage.shape === 'frame') { const o = 2 * clamp(stage.rect.left - 7, 9, 26); scl.value.set(a.w + o, a.h + o, 300); return rot(r, -my * .03, mx * .04, 0); }
      const f = Math.min(a.w, a.h * (stage.shape === 'gear' ? 1 : 1.2)); scl.value.setScalar(f);
      rot(r, .12 - my * .2, -.32 + mx * .35 + Math.sin(t * .5) * .22, stage.shape === 'gear' ? -t * .12 : 0);
    };
    place(A, pU.uPosA, pU.uSclA, pU.uRotA, i === 0); place(B, pU.uPosB, pU.uSclB, pU.uRotB, false);
    if (prevFrom !== A.shape) pGeo.setAttribute('aFrom', shape(prevFrom = A.shape));
    if (prevTo !== B.shape) pGeo.setAttribute('aTo', shape(prevTo = B.shape));
    pU.uMix.value = mix; pU.uBurst.value = Math.min(W, 1100) * .15; pU.uMouse.value.set(ptr.px, ptr.py);
    pU.uPush.value = lerp(pU.uPush.value, now() - ptr.last < .25 ? 1 : 0, 1 - Math.exp(-dt * 5));
    pU.uAlpha.value = reduced ? 0 : lerp(A.alpha ?? 1, B.alpha ?? 1, mix) * (page === 'home' ? smooth(.12, .34, s.hero) : 1); points.visible = pU.uAlpha.value > .01;

    /* Solid object: intro fill, scroll-out dissolve, and (home) the finished mark at the end. */
    const own = solidMat.userData; let dissolve = smooth(.22, .8, s.hero);
    own.uFill.value = reduced ? 2 : lerp(-.1, 1.2, smooth(.35, 2.2, age));
    if (page === 'home') {
      const end = st[st.length - 1], done = reduced ? (s.y > innerHeight ? 1 : 0) : smooth(end.from - innerHeight * .1, end.from + innerHeight * .22, s.sy);
      if (done > 0) {
        const a = world(end.rect); solid.position.set(a.x, a.y, 0); solid.scale.setScalar(Math.min(a.w, a.h * 1.2));
        solid.rotation.set(.12 - my * .2, -.32 + mx * .35 + Math.sin(t * .5) * .22, 0); dissolve = 1 - done; pU.uAlpha.value *= 1 - done * .9;
      } else { solid.position.set(heroPose.x, heroPose.y, 0); solid.scale.setScalar(heroPose.k); solid.rotation.set(heroPose.rx, heroPose.ry, 0); }
      solid.children.forEach((m, k) => { m.position.z = Math.sin(t * .9 - k * 1.1) * .035 + k * .05; });
    } else {
      const k = Math.min(150, a0.w * .24), far = (1 - intro) * 170 + s.hero * 260;
      solid.position.set(a0.x, a0.y, 30); solid.rotation.set(-my * .07, mx * .09, 0);
      solid.children.forEach((m, n) => { const [sx, sy] = SIGN[n]; m.scale.setScalar(k); m.position.set(sx * (a0.w / 2 + 20 + far - k * .4), sy * (a0.h / 2 + 20 + far * .7 - k * .4), s.hero * 200); });
    }
    own.uDissolve.value = dissolve; solid.visible = dissolve < .99;

    if (stack) { const r = s.pin && s.pin.rect; stack.group.visible = !!r && r.bottom > -60 && r.top < H + 60; if (stack.group.visible) stack.pose(world(r), s.pin.p, mx, my, t); }

    renderer.clear(); pass(bgMat, null); renderer.clearDepth(); renderer.render(scene, camera);

    /* Drop resolution once if the machine is struggling. */
    if (!reduced && dpr > 1 && ++frames > 90) { slow += dt > .026 ? 1 : -.5; slow = Math.max(0, slow); if (slow > 70) { dpr = 1; slow = 0; resize(); } }
  }
  /* Build later shapes during idle time so the first morph does not hitch. */
  const warm = names => { const n = names.shift(); if (!n) return; shape(n); (window.requestIdleCallback || setTimeout)(() => warm(names)); };
  return { update, resize, warm };
}
