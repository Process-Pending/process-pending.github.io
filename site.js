/* Process Pending: scroll choreography and the SnipSnippedy demo.
   Without JavaScript, or with reduced motion, the page is a normal static layout. */
const root = document.documentElement;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const motion = root.classList.contains('motion');
const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/* ---------- menu (small screens) ---------- */
const toggle = $('.menu-toggle'), links = $('#links');
function menu(open) { root.classList.toggle('menu-open', open); toggle.setAttribute('aria-expanded', String(open)); toggle.textContent = open ? 'Close' : 'Menu'; }
toggle.addEventListener('click', () => menu(!root.classList.contains('menu-open')));
links.addEventListener('click', e => { if (e.target.closest('a')) menu(false); });
addEventListener('keydown', e => { if (e.key === 'Escape' && root.classList.contains('menu-open')) { menu(false); toggle.focus(); } });
matchMedia('(min-width: 761px)').addEventListener('change', () => menu(false));

/* ---------- text splitting: words stay real text, spaces included ---------- */
function split(el, wrap) {
  let i = 0;
  for (const node of [...el.childNodes]) {
    if (node.nodeType !== 3) continue;
    const f = document.createDocumentFragment();
    node.textContent.split(/(\s+)/).forEach(t => {
      if (!t) return; if (!t.trim()) return f.append(' ');
      const s = document.createElement('span'); s.className = 'w'; s.style.setProperty('--i', i++);
      if (wrap) { const b = document.createElement('span'); b.textContent = t; s.append(b); } else s.textContent = t;
      f.append(s);
    });
    node.replaceWith(f);
  }
  el.style.setProperty('--n', i);
}
if (motion) {
  $$('[data-words]').forEach(el => split(el, true));
  $$('[data-lit]').forEach(el => split(el, false));
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -12% 0px' });
  $$('[data-words],[data-reveal]').forEach(el => io.observe(el));
  requestAnimationFrame(() => root.classList.add('ready'));
}

/* ---------- elements driven by scroll ---------- */
const hero = $('[data-hero]'), heroPinned = !!$('.hero-pin'), band = $('[data-band]'), labs = $('[data-labs]'), track = $('.labs-track'), steps = $('[data-steps]'), stepEls = $$('.step');
const tilts = $$('[data-tilt]'), grows = $$('[data-grow]'), lits = $$('[data-lit]'), stretches = $$('[data-stretch]'), stageEls = $$('[data-stage]:not(.demo-screen)'), pinStage = $('[data-pin-stage]');
const set = (el, k, v) => { if (el['_' + k] !== v) { el['_' + k] = v; el.style.setProperty(k, v); } };
const pinned = el => { const r = el.getBoundingClientRect(); return { r, p: clamp(-r.top / Math.max(1, r.height - innerHeight)) }; };
let sy = scrollY, vh = innerHeight, scene = null, last = 0;

/* Particle stages. from/to: the scroll range in which the shape is fully formed. */
function stages(rects, labsR) {
  const y = scrollY, out = [];
  stageEls.forEach((el, i) => {
    const r = rects[i], mid = y + r.top + r.height / 2 - vh / 2, shape = el.dataset.stage;
    if (i === 0) { const h = hero.offsetHeight - (heroPinned ? vh : 0); out.push({ shape, rect: r, from: -1, to: h * (heroPinned ? .3 : .18), alpha: heroPinned ? 1 : .8 }); }
    else if (shape === 'gear') {
      const a = y + labsR.top, L = labsR.height - vh;
      [['gear', -.05, .2], ['bubbles', .4, .6], ['pad', .8, 1]].forEach(([s, f, t]) => out.push({ shape: s, rect: r, from: a + L * f, to: a + L * t }));
    }
    else if (shape === 'field') out.push({ shape, rect: r, from: y + r.top - vh * .1, to: 1e9, alpha: .22 });
    else out.push({ shape, rect: r, from: mid - vh * .12, to: mid + vh * .16 });
  });
  /* The closing mark must be finished before the page runs out of scroll. */
  const end = out[out.length - 1];
  if (out.length > 1 && end.shape === 'chevron') end.from = Math.min(end.from, root.scrollHeight - vh * 1.27);
  return out;
}

function frame(t) {
  const dt = Math.min(.05, (t - last) / 1000 || .016); last = t;
  sy = motion ? sy + (scrollY - sy) * (1 - Math.exp(-dt * 8)) : scrollY;

  /* read */
  const H = pinned(hero), heroP = heroPinned ? H.p : clamp(-H.r.top / Math.max(1, H.r.height * .9));
  const L = labs && pinned(labs), S = steps && pinned(steps), bandR = band && band.getBoundingClientRect();
  const rects = stageEls.map(el => el.getBoundingClientRect()), pinR = pinStage && pinStage.getBoundingClientRect();
  const mids = motion ? [tilts, grows, lits, stretches].map(g => g.map(el => { const r = el.getBoundingClientRect(); return { top: r.top / vh, mid: (r.top + r.height / 2) / vh, h: r.height / vh }; })) : null;
  const st = scene && stages(rects, L && L.r);

  /* write */
  if (motion) {
    set(hero, '--p', heroP.toFixed(4)); hero.classList.toggle('gone', heroPinned && heroP > .4);
    if (labs) set(track, '--x', (smooth(.2, .4, L.p) + smooth(.6, .8, L.p)).toFixed(4));
    if (S) { const n = Math.min(2, Math.floor(S.p * 3.02)); stepEls.forEach((el, i) => { el.classList.toggle('on', i === n); el.classList.toggle('past', i < n); }); }
    const [a, b, c, d] = mids;
    tilts.forEach((el, i) => set(el, '--q', (1 - smooth(.55, 1.15, a[i].mid)).toFixed(4)));
    grows.forEach((el, i) => set(el, '--q', (1 - smooth(.1, .95, b[i].top)).toFixed(4)));
    lits.forEach((el, i) => set(el, '--l', clamp((.88 - c[i].top) / (c[i].h + .3)).toFixed(4)));
    stretches.forEach((el, i) => set(el, '--s', smooth(.3, 1.08, 1.3 - d[i].mid).toFixed(3)));
  }
  if (scene) {
    const pinP = S ? (motion ? S.p * 3 : 1.9) : 0;
    scene.update({ y: scrollY, sy, hero: motion ? heroP : 0, stages: st, band: bandR && { top: bandR.top, bottom: bandR.bottom, amp: bandAmp() }, pin: pinR && { rect: pinR, p: pinP } }, dt);
  }
}
const bandAmp = () => Math.min(innerWidth * .11, 150);

/* Reduced motion draws only when something moved; otherwise run every frame. */
let queued = false;
const request = () => { if (!queued) { queued = true; requestAnimationFrame(t => { queued = false; frame(t); }); } };
if (motion) (function loop(t) { frame(t); requestAnimationFrame(loop); })(performance.now());
else addEventListener('scroll', request, { passive: true });
addEventListener('resize', () => { vh = innerHeight; scene && scene.resize(); if (!motion) request(); });

/* Keyboard users tabbing back into faded hero buttons are taken to them. */
if (heroPinned && motion) hero.addEventListener('focusin', () => { if (hero.classList.contains('gone')) scrollTo({ top: 0, behavior: 'instant' }); });

/* ---------- three.js, loaded after the content; the CSS look remains if it fails ---------- */
(async () => {
  try {
    const canvas = $('#scene'), { createScene } = await import('/scene.js');
    const page = document.body.dataset.page;
    scene = createScene({ canvas, page, reduced: !motion });
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); scene = null; root.classList.remove('webgl'); });
    root.classList.add('webgl');
    if (motion) scene.warm(page === 'home' ? ['chevron', 'frame', 'gear', 'bubbles', 'pad'] : ['frame', 'field']); else request();
  } catch (e) { console.warn('3D layer unavailable, using the static design.', e); }
})();

/* ---------- SnipSnippedy demo (unchanged behaviour) ---------- */
const captions = ['Select a region with the capture shortcut.', 'Add arrows and redact sensitive content in Markup.', 'Copy the result to your clipboard.'];
$$('.demo').forEach(el => {
  const screen = $('[data-demo]', el), buttons = $$('[data-step]', el), play = $('[data-play]', el);
  let step = 0, timer = null, visible = true, running = !reduced.matches;
  function show(n) { step = n; screen.dataset.stage = n; buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === n))); $('.demo-caption', el).textContent = captions[n]; }
  function sync() { clearInterval(timer); timer = null; play.textContent = running ? 'Pause' : 'Play'; play.setAttribute('aria-pressed', String(running)); if (running && visible && !document.hidden) timer = setInterval(() => show((step + 1) % 3), 3200); }
  buttons.forEach(b => b.addEventListener('click', () => { running = false; show(Number(b.dataset.step)); sync(); }));
  play.addEventListener('click', () => { running = !running; sync(); });
  new IntersectionObserver(es => { visible = es[0].isIntersecting; sync(); }, { threshold: .1 }).observe(el);
  document.addEventListener('visibilitychange', sync);
  reduced.addEventListener('change', () => { if (reduced.matches) running = false; sync(); });
  show(0); sync();
});
