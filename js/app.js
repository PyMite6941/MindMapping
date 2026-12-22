// The board itself: papers, pins, strings, and everything you can do to them.
// A node's x/y IS its pin. The paper hangs from it, strings run pin to pin.
(() => {
  const $ = id => document.getElementById(id);
  const stage = $('stage'), world = $('world'), cards = $('cards'), strings = $('strings'),
        tags = $('tags'), pins = $('pins'), bar = $('bar'), marquee = $('marquee');
  const PIN_DROP = 14;           // pin sits this far below the top edge of the paper
  const { PAPERS, COLORS } = Store;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  let board = { id: '', made: 0 };   // the board on the wall; its contents are the next line
  let nodes = [], links = [], view = { x: 0, y: 0, z: 1 };
  let stringColor = 'red';
  let sel = new Set();           // selected node ids
  let selLink = null;            // or one selected string
  let editing = null;            // node id being written on
  let act = null;                // what the pointer is doing right now
  const els = new Map();         // node id -> { card, pin, text }
  const lines = new Map();       // link id -> { g, tag }

  const shelf = new Map();       // every saved board, id -> doc
  const media = new Map();       // media id -> { blob, url }
  const rolls = new Map();       // board id -> its undo history, for this visit
  let trail = [];                // boards we came through, for "back"
  let guest = null;              // 'page' or 'link' when showing someone's shared copy
  const node = id => nodes.find(n => n.id === id);
  const link = id => links.find(l => l.id === id);
  const make = (tag, cls, parent) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    parent?.append(e);
    return e;
  };

  // ---------- history + saving ----------
  const snap = () => ({ title: $('title').value, nodes: nodes.map(n => ({ ...n })), links: links.map(l => ({ ...l })) });
  let last, undos = [], redos = [], mergeKey = null, mergeAt = 0;

  // Call after a change. Same key in quick succession = one undo step (arrow-key nudges).
  function commit(key = null) {
    if (!(key && key === mergeKey && Date.now() - mergeAt < 900)) undos.push(last);
    if (undos.length > 200) undos.shift();
    mergeKey = key; mergeAt = Date.now();
    last = snap(); redos = [];
    history(); save();
  }
  function travel(from, to) {
    if (!from.length) return;
    stopEditing();
    if (!from.length) return;
    to.push(last);
    last = from.pop();
    mergeKey = null;
    nodes = last.nodes.map(n => ({ ...n }));
    links = last.links.map(l => ({ ...l }));
    $('title').value = last.title;
    sel = new Set([...sel].filter(node));
    if (!link(selLink)) selLink = null;
    render(); history(); save();
  }
  const history = () => {
    document.querySelector('[data-do=undo]').disabled = !undos.length;
    document.querySelector('[data-do=redo]').disabled = !redos.length;
  };

  const pack = () => ({ id: board.id, made: board.made, title: $('title').value.trim() || 'Untitled board',
    view: { ...view }, nodes: nodes.map(n => ({ ...n })), links: links.map(l => ({ ...l })) });
  let timer = 0;
  const save = () => { clearTimeout(timer); timer = setTimeout(flush, 350); };
  function flush() {
    clearTimeout(timer); timer = 0;
    const doc = pack();
    shelf.set(doc.id, doc);
    return Store.putBoard(doc).then(() => { if (!guest) radio?.postMessage(doc.id); },
      () => toast('Could not save in this browser. Use “Save file” to keep your work.'));
  }
  addEventListener('visibilitychange', () => { if (document.hidden && timer) flush(); });
  addEventListener('pagehide', () => { if (timer) flush(); });

  // the same board open in another tab: pick up what changed there
  let radio;
  try { radio = new BroadcastChannel('thought-boards'); } catch { /* not available; tabs just won't sync */ }
  if (radio) radio.onmessage = async ({ data: id }) => {
    if (guest) return;
    const doc = await Store.board(id);
    if (!doc) return;
    shelf.set(id, doc);
    if (id !== board.id || timer || act || editing) return;
    await fetchMedia(doc);
    if (id !== board.id || timer || act || editing) return;
    undos.push(last); redos = [];
    ({ nodes, links } = doc);
    $('title').value = doc.title;
    sel.clear(); selLink = null;
    last = snap(); render(); history();
  };

  let toastTimer;
  function toast(msg, ...actions) {
    const t = $('toast');
    t.textContent = msg;
    for (const [label, fn] of actions) { const b = make('button', '', t); b.textContent = label; b.onclick = () => { t.hidden = true; fn(); }; }
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.hidden = true, actions.length ? 9000 : 5000);
  }

  // ---------- view ----------
  const toWorld = (cx, cy) => ({ x: (cx - view.x) / view.z, y: (cy - view.y) / view.z });
  function drawView() {
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`;
    const s = 640 * view.z;
    stage.style.backgroundSize = `${s}px ${s}px`;
    stage.style.backgroundPosition = `${view.x % s}px ${view.y % s}px`;
    $('zoom').textContent = Math.round(view.z * 100) + '%';
    placeBar();
  }
  function zoomAt(cx, cy, z) {
    const p = toWorld(cx, cy);
    z = Math.min(3, Math.max(0.15, z));
    view = { z, x: cx - p.x * z, y: cy - p.y * z };
    drawView(); save();
  }
  // the cork you can actually see, between the frame and the ledge
  function opening() {
    const css = getComputedStyle(document.documentElement);
    const f = parseFloat(css.getPropertyValue('--frame')), l = parseFloat(css.getPropertyValue('--ledge'));
    return { l: f, t: f + 20, r: innerWidth - f, b: innerHeight - l };
  }
  const middle = () => { const o = opening(); return { x: (o.l + o.r) / 2, y: (o.t + o.b) / 2 }; };
  function box(n) {
    const c = els.get(n.id).card, w = c.offsetWidth;
    return { l: n.x - w / 2, r: n.x + w / 2, t: n.y - PIN_DROP, b: n.y - PIN_DROP + c.offsetHeight };
  }
  const hits = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
  function fit() {
    const o = opening(), m = middle();
    if (!nodes.length) { view = { ...m, z: 1 }; drawView(); return save(); }
    const bs = nodes.map(box);
    const l = Math.min(...bs.map(b => b.l)), r = Math.max(...bs.map(b => b.r)),
          t = Math.min(...bs.map(b => b.t)), b = Math.max(...bs.map(b => b.b));
    const z = Math.max(0.15, Math.min(1.25, (o.r - o.l - 60) / (r - l), (o.b - o.t - 50) / (b - t)));
    view = { z, x: m.x - (l + r) / 2 * z, y: m.y - (t + b) / 2 * z };
    drawView(); save();
  }

  // ---------- drawing papers ----------
  const SHOWS = ['photo', 'video', 'audio', 'file', 'link', 'board'];   // papers with something on them besides words
  const HINT = { sticky: 'Write a thought', index: 'Heading, then details', tape: 'Label', link: 'What is it?', board: '' };
  function build(n) {
    const card = make('div', '', cards);
    card.dataset.id = n.id;
    card.tabIndex = 0;
    const shot = SHOWS.includes(n.type) ? make('div', 'shot', card) : null;
    const text = make('div', 'text', card);
    text.dataset.hint = HINT[n.type] ?? 'Caption';
    text.addEventListener('input', () => { const m = node(n.id); if (m) m.text = text.textContent; placeBar(); });
    text.addEventListener('blur', () => { if (editing === n.id) stopEditing(); });
    if (n.type !== 'tape') make('div', 'size', card);
    const pin = make('div', '', pins);
    pin.dataset.pin = n.id;
    pin.title = 'Drag to tie a string';
    make('i', '', pin);
    const e = { type: n.type, card, pin, text, shot, swing: 0, speed: 0 };
    els.set(n.id, e);
    return e;
  }
  function drawNode(n) {
    let e = els.get(n.id);
    if (e && e.type !== n.type) { e.card.remove(); e.pin.remove(); e = null; }   // an empty photo became a video, say
    e ||= build(n);
    const on = sel.has(n.id);
    e.card.className = `card ${n.type} p-${n.color}` + (on ? ' selected' : '') + (on && sel.size === 1 ? ' only' : '')
      + (editing === n.id ? ' editing' : '') + (act?.type === 'move' && act.ids.has(n.id) ? ' dragging' : '');
    e.card.style.left = n.x + 'px';
    e.card.style.top = n.y - PIN_DROP + 'px';
    e.card.style.width = n.w ? n.w + 'px' : '';
    e.card.style.zIndex = nodes.indexOf(n);
    e.card.style.setProperty('--r', n.rot + e.swing + 'deg');
    const words = n.type === 'board' ? shelf.get(n.to)?.title || (n.to ? 'This board is not here' : 'Double-click to choose a board') : n.text;
    if (e.text.textContent !== words) e.text.textContent = words;
    if (e.shot) {
      const shows = n.type === 'board' ? shelf.get(n.to) || n.to : [n.media, n.url, n.name].join('|');
      if (e.shows !== shows) { e.shows = shows; e.shot.replaceChildren(); fill(e.shot, n); }
    }
    e.pin.className = `pin c-${n.pin}`;
    e.pin.style.left = n.x + 'px';
    e.pin.style.top = n.y + 'px';
  }

  // ---------- what's on the paper ----------
  const note = (shot, words) => { make('span', 'note', shot).textContent = words; };
  const iconBtn = (parent, cls, label, fn) => {
    const b = make('button', cls, parent);
    b.setAttribute('aria-label', label); b.title = label;
    b.onclick = () => { if (!justDragged) fn(b); };
    return b;
  };
  function player(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    const host = u.hostname.replace(/^(www|m|music)\./, ''), path = u.pathname;
    if (/^(youtube(-nocookie)?\.com|youtu\.be)$/.test(host)) {
      const id = host === 'youtu.be' ? path.slice(1) : u.searchParams.get('v') || path.match(/^\/(?:shorts|embed|live)\/([\w-]+)/)?.[1];
      if (!/^[\w-]{11}$/.test(id || '')) return null;
      const start = parseInt(u.searchParams.get('t') || u.searchParams.get('start')) || 0;
      return { site: 'YouTube', still: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&start=${start}` };
    }
    const vimeo = /^(player\.)?vimeo\.com$/.test(host) && path.match(/(\d{6,})/)?.[1];
    if (vimeo) return { site: 'Vimeo', src: `https://player.vimeo.com/video/${vimeo}?autoplay=1` };
    return null;
  }
  const isVideoFile = url => /\.(mp4|webm|ogv|mov)$/i.test(new URL(url).pathname);
  const visit = url => { const a = make('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.click(); };
  const bytes = n => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';

  function fill(shot, n) {
    const src = media.get(n.media)?.url;
    shot.className = 'shot';
    shot.style.aspectRatio = '';
    if (n.type === 'link') {
      make('span', 'site', shot).textContent = n.url ? new URL(n.url).hostname.replace(/^www\./, '') : 'Web link';
      if (n.url) iconBtn(shot, 'go', 'Open link', () => visit(n.url)).textContent = '↗';
      return;
    }
    if (n.type === 'board') {
      const doc = shelf.get(n.to);
      return doc ? shot.append(thumb(doc)) : note(shot, '?');
    }
    if (n.type === 'photo' || n.type === 'video') shot.style.aspectRatio = n.ratio || (n.type === 'video' ? 16 / 9 : '');
    const lost = n.media && !src;
    if (lost && n.type !== 'file') return note(shot, 'Not included in this copy');
    if (n.type === 'photo') {
      if (!src) return note(shot, 'Double-click to choose a photo, video or file');
      const i = make('img', '', shot); i.src = src; i.alt = n.text; i.draggable = false;
    } else if (n.type === 'video') {
      const p = !n.media && player(n.url);
      if (p) {
        if (p.still) { const i = make('img', '', shot); i.src = p.still; i.alt = ''; i.draggable = false; i.referrerPolicy = 'no-referrer'; }
        else note(shot, p.site);
        // these players refuse to run inside a page opened straight from disk
        const disk = location.protocol === 'file:';
        iconBtn(shot, 'play', disk ? `Watch on ${p.site}` : 'Play', b => {
          if (disk) return visit(n.url);
          const f = make('iframe', '', shot);
          f.src = p.src; f.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture'; f.allowFullscreen = true;
          f.referrerPolicy = 'strict-origin-when-cross-origin'; f.title = n.text || p.site;
          b.remove();
        });
        return;
      }
      const v = make('video', '', shot);
      v.src = src ? src + '#t=0.1' : n.url;      // a moment in, since frame zero is often black
      v.preload = 'metadata'; v.playsInline = true;
      const b = iconBtn(shot, 'play', 'Play', () => { v.controls = true; b.hidden = true; v.play().catch(() => toast('This browser cannot play that video.')); });
      v.onended = () => { v.controls = false; b.hidden = false; };
    } else if (n.type === 'audio') {
      const a = make('audio', '', shot);
      a.src = src || '';
      make('i', 'reel', shot); make('i', 'reel', shot);
      const b = iconBtn(shot, 'play', 'Play', () => a.paused ? a.play().catch(() => toast('This browser cannot play that sound.')) : a.pause());
      a.onplay = a.onpause = () => { shot.classList.toggle('playing', !a.paused); b.setAttribute('aria-label', a.paused ? 'Play' : 'Pause'); b.title = a.paused ? 'Play' : 'Pause'; };
    } else if (n.type === 'file') {
      make('span', 'ext', shot).textContent = (n.name.match(/\.(\w{1,5})$/)?.[1] || 'file').toUpperCase();
      make('span', 'size-of', shot).textContent = lost ? 'Not included' : bytes(n.size);
      if (!lost) iconBtn(shot, 'go', 'Download file', () => Files.download(media.get(n.media).blob, n.name || 'file')).textContent = '↓';
    }
  }

  // a board in miniature
  const ROOM = { sticky: [184, 176], index: [264, 158], photo: [214, 240], tape: [240, 78], video: [300, 230], audio: [230, 170], file: [190, 170], link: [230, 120], board: [230, 210] };
  function extent(list) {
    const e = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
    for (const n of list) {
      const w = n.w || ROOM[n.type][0], h = ROOM[n.type][1];
      e.l = Math.min(e.l, n.x - w / 2); e.r = Math.max(e.r, n.x + w / 2);
      e.t = Math.min(e.t, n.y - PIN_DROP); e.b = Math.max(e.b, n.y - PIN_DROP + h);
    }
    return list.length ? e : { l: -300, t: -200, r: 300, b: 200 };
  }
  function thumb(doc) {
    const e = extent(doc.nodes), root = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), at = new Map();
    root.setAttribute('class', 'thumb');
    root.setAttribute('viewBox', `${e.l - 60} ${e.t - 60} ${e.r - e.l + 120} ${e.b - e.t + 120}`);
    for (const n of doc.nodes) {
      const [w, h] = ROOM[n.type], q = svg('rect', n.type === 'photo' || n.type === 'video' ? 'pic' : `p-${n.color}`, root);
      for (const [k, v] of Object.entries({ x: n.x - (n.w || w) / 2, y: n.y - PIN_DROP, width: n.w || w, height: h, transform: `rotate(${n.rot} ${n.x} ${n.y})` })) q.setAttribute(k, v);
      at.set(n.id, n);
    }
    for (const l of doc.links) svg('path', `c-${l.color}`, root).setAttribute('d', curve(at.get(l.a), at.get(l.b), l.id).d);
    return root;
  }

  // ---------- drawing strings ----------
  // Slack grows with length; the id picks a slightly different droop for each one.
  function curve(a, b, id) {
    let h = 0;
    for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const sag = Math.min(110, 8 + d * (0.13 + (Math.abs(h) % 100) / 1000));
    const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + sag };
    // just clear of each pin: where you take hold to move that end
    const t = Math.min(0.3, 46 / (d || 1)), on = u => ({ x: (1 - u) ** 2 * a.x + 2 * u * (1 - u) * c.x + u * u * b.x, y: (1 - u) ** 2 * a.y + 2 * u * (1 - u) * c.y + u * u * b.y });
    return { ends: [on(t), on(1 - t)], d: `M${a.x} ${a.y}Q${c.x} ${c.y} ${b.x} ${b.y}`, mid: { x: (a.x + b.x) / 4 + c.x / 2, y: (a.y + b.y) / 4 + c.y / 2 } };
  }
  const svg = (tag, cls, parent) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    e.setAttribute('class', cls);
    parent.append(e);
    return e;
  };
  function buildString() {
    const g = svg('g', '', strings);
    const paths = ['shade', 'halo', 'edge', 'yarn', 'twist', 'hit'].map(c => svg('path', c, g));
    paths[0].setAttribute('transform', 'translate(4 7)');
    const loops = [svg('circle', 'loop', g), svg('circle', 'loop', g)];
    loops.forEach(c => c.setAttribute('r', 11.5));
    const grips = ['a', 'b'].map(end => {
      const c = svg('circle', 'grip', g);
      c.setAttribute('r', 9); c.dataset.grip = end;
      svg('title', '', c).textContent = 'Drag to another paper';
      return c;
    });
    return { g, paths, loops, grips };
  }
  function layString(s, a, b, id) {
    const k = curve(a, b, id);
    s.paths.forEach(p => p.setAttribute('d', k.d));
    [a, b].forEach((p, i) => { s.loops[i].setAttribute('cx', p.x); s.loops[i].setAttribute('cy', p.y + 1); });
    k.ends.forEach((p, i) => { s.grips[i].setAttribute('cx', p.x); s.grips[i].setAttribute('cy', p.y); });
    return k.mid;
  }
  function drawLink(l) {
    let s = lines.get(l.id);
    if (!s) {
      s = buildString();
      s.g.dataset.link = l.id;
      s.tag = make('div', 'tag', tags);
      s.tag.dataset.link = l.id;
      lines.set(l.id, s);
    }
    const a = node(l.a), b = node(l.b);
    s.g.setAttribute('class', `string c-${l.color}` + (selLink === l.id ? ' selected' : '') + (reading && (l.a === reading || l.b === reading) ? ' quiet' : '') + (act?.rehang === l.id ? ' untied' : ''));
    const mid = layString(s, a, b, l.id);
    s.tag.hidden = !l.label;
    s.tag.textContent = l.label;
    s.tag.style.left = mid.x + 'px';
    s.tag.style.top = mid.y + 'px';
    // tilt with the string, but never far enough to be hard to read
    let deg = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
    if (deg > 90) deg -= 180; if (deg < -90) deg += 180;
    s.tag.style.setProperty('--r', Math.max(-9, Math.min(9, deg / 4)) + 'deg');
  }

  function render() {
    const ids = new Set(nodes.map(n => n.id)), lids = new Set(links.map(l => l.id));
    for (const [id, e] of els) if (!ids.has(id)) { els.delete(id); e.card.remove(); e.pin.remove(); }
    for (const [id, s] of lines) if (!lids.has(id)) { s.g.remove(); s.tag.remove(); lines.delete(id); }
    nodes.forEach(drawNode);
    links.forEach(drawLink);
    drawBar();
  }
  const redrawMoved = ids => {
    for (const n of nodes) if (ids.has(n.id)) drawNode(n);
    for (const l of links) if (ids.has(l.a) || ids.has(l.b)) drawLink(l);
  };

  // ---------- paper swinging on its pin ----------
  let swinging = false;
  function push(ids, dx) {
    if (calm.matches) return;
    for (const id of ids) { const e = els.get(id); if (e) e.speed = Math.max(-5, Math.min(5, e.speed + dx * 0.09)); }
    if (!swinging) { swinging = true; requestAnimationFrame(swing); }
  }
  function swing() {
    let moving = false;
    for (const n of nodes) {
      const e = els.get(n.id);
      if (!e || (!e.swing && !e.speed)) continue;
      e.speed = (e.speed - e.swing * 0.055) * 0.9;
      e.swing = Math.max(-16, Math.min(16, e.swing + e.speed));
      if (Math.abs(e.swing) < 0.05 && Math.abs(e.speed) < 0.05) e.swing = e.speed = 0;
      else moving = true;
      e.card.style.setProperty('--r', n.rot + e.swing + 'deg');
    }
    swinging = moving;
    if (moving) requestAnimationFrame(swing);
  }

  // ---------- changing things ----------
  function select(ids = [], lid = null) {
    stopEditing();
    sel = new Set(ids); selLink = lid;
    render();
  }
  function addNode(type, x, y, more = {}) {
    const n = { id: uid(), type, x, y, w: 0, text: '', color: type === 'sticky' ? 'yellow' : 'white', media: '', ratio: 0, url: '', to: '', name: '', size: 0,
      pin: COLORS[Math.random() * 4 | 0], rot: +(Math.random() * 7 - 3.5).toFixed(1), ...more };
    if (type === 'tape') n.rot /= 2;
    nodes.push(n);
    drawNode(n);
    return n;
  }
  // nearest bare patch of cork, spiralling out from where we'd like it
  function findSpot(n, x, y) {
    const taken = nodes.filter(o => o !== n).map(box);
    for (let i = 0; i < 3000; i++) {
      n.x = x + Math.cos(i * 2.4) * 26 * Math.sqrt(i);
      n.y = y + Math.sin(i * 2.4) * 26 * Math.sqrt(i);
      const b = box(n);
      if (!taken.some(o => hits(b, o))) return;
    }
  }
  function addAtMiddle(type, more) {
    const m = middle(), p = toWorld(m.x, m.y), n = addNode(type, p.x, p.y, more);
    const h = els.get(n.id).card.offsetHeight / 2;
    findSpot(n, p.x, p.y - h + PIN_DROP);
    reveal(n);
    return n;
  }
  function reveal(n) {
    const o = opening(), b = box(n), z = view.z;
    const L = b.l * z + view.x, R = b.r * z + view.x, T = b.t * z + view.y, B = b.b * z + view.y;
    if (L < o.l + 15) view.x += o.l + 15 - L; else if (R > o.r - 15) view.x -= R - o.r + 15;
    if (T < o.t + 15) view.y += o.t + 15 - T; else if (B > o.b - 15) view.y -= B - o.b + 15;
    drawView();
  }
  function tie(a, b) {
    if (a === b) return null;
    const old = links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a));
    if (old) return old;
    const l = { id: uid(), a, b, color: stringColor, label: '' };
    links.push(l);
    return l;
  }
  function tieSelected() {
    const [first, ...rest] = sel, before = links.length;
    rest.forEach(id => tie(first, id));
    if (links.length > before) { commit(); render(); }
  }
  function branch(id) {
    stopEditing();
    const p = node(id), n = addNode(p.type === 'index' ? 'index' : 'sticky', p.x, p.y, { color: p.type === 'sticky' ? p.color : p.type === 'index' ? 'white' : 'yellow' });
    // head away from whatever this paper is already tied to, so branches fan outward
    const near = links.filter(l => l.a === id || l.b === id).map(l => node(l.a === id ? l.b : l.a));
    let ax = 0, ay = 0;
    for (const o of near) { const d = Math.hypot(p.x - o.x, p.y - o.y) || 1; ax += (p.x - o.x) / d; ay += (p.y - o.y) / d; }
    const ang = Math.hypot(ax, ay) > 0.2 ? Math.atan2(ay, ax) : 0.25;
    findSpot(n, p.x + Math.cos(ang) * 290, p.y + Math.sin(ang) * 270);
    tie(id, n.id);
    commit(); reveal(n); edit(n.id);
  }
  function removeSelected() {
    if (selLink) links = links.filter(l => l.id !== selLink);
    else if (sel.size) {
      nodes = nodes.filter(n => !sel.has(n.id));
      links = links.filter(l => !sel.has(l.a) && !sel.has(l.b));
    } else return;
    editing = null; sel.clear(); selLink = null;
    commit(); render();
  }
  // Papers and the strings among them, with fresh ids so they can land on any board.
  function lift(ids, from = { nodes, links }) {
    const twin = new Map(), out = { nodes: [], links: [] };
    for (const n of from.nodes) if (ids.has(n.id)) { const id = uid(); twin.set(n.id, id); out.nodes.push({ ...n, id }); }
    for (const l of from.links) if (twin.has(l.a) && twin.has(l.b)) out.links.push({ ...l, id: uid(), a: twin.get(l.a), b: twin.get(l.b) });
    return out;
  }
  function land(group, dx, dy) {
    for (const n of group.nodes) { n.x += dx; n.y += dy; }
    nodes.push(...group.nodes); links.push(...group.links);
    commit(); select(group.nodes.map(n => n.id));
  }
  const copySelected = () => land(lift(sel), 36, 40);

  // ---------- between boards ----------
  async function sendTo(id, ids = new Set(sel), copy = false) {
    const target = await Store.board(id);
    if (!target || id === board.id || !ids.size) return;
    const before = { title: target.title, nodes: target.nodes.map(n => ({ ...n })), links: target.links.map(l => ({ ...l })) };
    const group = lift(ids), a = extent(target.nodes), g = extent(group.nodes);
    const dx = target.nodes.length ? a.l - g.l : 0, dy = target.nodes.length ? a.b + 70 - g.t : 0;
    for (const n of group.nodes) { n.x += dx; n.y += dy; }
    target.nodes.push(...group.nodes); target.links.push(...group.links);
    await Store.putBoard(target);
    shelf.set(id, target);
    // so undo over there takes back only this
    const roll = rolls.get(id);
    if (roll) { roll.undos.push(before); roll.redos = []; }
    const home = board.id, gone = { nodes: nodes.filter(n => ids.has(n.id)), links: links.filter(l => ids.has(l.a) || ids.has(l.b)) };
    if (!copy) {
      nodes = nodes.filter(n => !ids.has(n.id));
      links = links.filter(l => !ids.has(l.a) && !ids.has(l.b));
      sel.clear(); selLink = null;
      commit();
    }
    render();
    const count = group.nodes.length === 1 ? '1 paper' : `${group.nodes.length} papers`;
    toast(`${copy ? 'Copied' : 'Moved'} ${count} to “${target.title}”.`, ['Undo', async () => {
      const landed = new Set(group.nodes.map(n => n.id));
      if (board.id !== home) await openBoard(home);
      const there = await Store.board(id);
      if (there) {
        there.nodes = there.nodes.filter(n => !landed.has(n.id));
        there.links = there.links.filter(l => !landed.has(l.a) && !landed.has(l.b));
        await Store.putBoard(there); shelf.set(id, there); rolls.delete(id);
      }
      if (!copy) {
        nodes.push(...gone.nodes.filter(n => !node(n.id)));
        links.push(...gone.links.filter(l => !link(l.id) && node(l.a) && node(l.b)));
        commit();
      }
      render();
    }], ['Go there', () => openBoard(id)]);
  }

  let textBefore = '';
  function edit(id) {
    if (editing === id || node(id).type === 'board') return;
    select([id]);
    editing = id;
    const n = node(id), t = els.get(id).text;
    textBefore = n.text;
    t.setAttribute('contenteditable', 'plaintext-only');
    if (t.contentEditable !== 'plaintext-only') t.contentEditable = 'true';
    t.spellcheck = true;
    quiet(id);
    render();
    t.focus({ preventScroll: true });
    getSelection().selectAllChildren(t);
    getSelection().collapseToEnd();
  }
  function stopEditing() {
    if (!editing) return;
    const id = editing, n = node(id), t = els.get(id)?.text;
    editing = null;
    quiet(null);
    if (t) { t.removeAttribute('contenteditable'); t.blur(); }
    if (n) { if (n.text !== textBefore) commit(); drawNode(n); }
  }

  // ---------- pictures, video, sound, files ----------
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const i = new Image();
      i.src = url;
      await i.decode();
      const ratio = i.naturalWidth / i.naturalHeight || 1;
      if (file.type === 'image/gif' || file.type === 'image/svg+xml') return { blob: file, ratio };   // redrawing would freeze a GIF
      const k = Math.min(1, 1400 / Math.max(i.naturalWidth, i.naturalHeight));
      const c = make('canvas');
      c.width = Math.max(1, i.naturalWidth * k); c.height = Math.max(1, i.naturalHeight * k);
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(i, 0, 0, c.width, c.height);
      return { blob: await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.86)), ratio };
    } finally { URL.revokeObjectURL(url); }
  }
  function videoShape(file) {
    const url = URL.createObjectURL(file), v = make('video');
    return new Promise((ok, no) => {
      v.onloadedmetadata = () => v.videoWidth ? ok(v.videoWidth / v.videoHeight) : no();
      v.onerror = no;
      setTimeout(no, 8000);
      v.preload = 'metadata'; v.src = url;
    }).finally(() => { v.removeAttribute('src'); URL.revokeObjectURL(url); });
  }
  async function keep(blob) {
    const id = uid();
    await Store.putMedia(id, blob);
    media.set(id, { blob, url: URL.createObjectURL(blob) });
    return id;
  }
  async function fetchMedia(doc) {
    await Promise.all(doc.nodes.map(async n => {
      if (!n.media || media.has(n.media)) return;
      const blob = await Store.media(n.media);
      if (blob && !media.has(n.media)) media.set(n.media, { blob, url: URL.createObjectURL(blob) });
    }));
  }
  // what kind of paper a file becomes; anything unplayable is still kept, as a file
  async function paperFor(f) {
    const text = f.name.replace(/\.\w+$/, '');
    if (f.type.startsWith('image/')) try { const p = await shrink(f); return { type: 'photo', media: await keep(p.blob), ratio: p.ratio }; } catch (e) { if (e?.name === 'QuotaExceededError') throw e; }
    if (f.type.startsWith('video/')) try { const ratio = await videoShape(f); return { type: 'video', media: await keep(f), ratio }; } catch (e) { if (e?.name === 'QuotaExceededError') throw e; }
    if (f.type.startsWith('audio/')) return { type: 'audio', media: await keep(f), text };
    return { type: 'file', media: await keep(f), text, name: f.name, size: f.size };
  }
  let photoFor = null;           // blank photo waiting for something, if any
  async function addFiles(files, at) {
    const target = photoFor; photoFor = null;
    const made = [];
    for (const f of files) {
      if (/\.(corkboard|json)$/i.test(f.name)) { await openFile(f); continue; }
      let paper;
      try { paper = await paperFor(f); }
      catch { toast(`There is not enough room in this browser to keep “${f.name}”.`); continue; }
      const empty = made.length ? null : node(target);
      if (empty) { Object.assign(empty, paper, { text: empty.text || paper.text || '' }); drawNode(empty); made.push(empty.id); continue; }
      const n = at ? addNode(paper.type, at.x + made.length * 40, at.y + made.length * 40, paper) : addAtMiddle(paper.type, paper);
      made.push(n.id);
    }
    if (made.length) { commit(); select(made); navigator.storage?.persist?.().catch(() => {}); }
  }
  function fromUrl(text) {
    const url = Store.webUrl(/^[\w-]+(\.[\w-]+)+([/?#]|$)/.test(text) ? 'https://' + text : text);
    if (!url) return null;
    return { type: player(url) || isVideoFile(url) ? 'video' : 'link', url };
  }
  const pickMedia = (forId = null) => { photoFor = forId; $('pick-photo').click(); };
  $('pick-photo').addEventListener('cancel', () => photoFor = null);
  $('pick-photo').onchange = e => { const f = [...e.target.files]; e.target.value = ''; addFiles(f); };

  // ---------- pointer ----------
  const fingers = new Map();
  let justDragged = false;       // so letting go over a play button doesn't press it
  // while papers are in hand: the bin, or another board, underneath the pointer
  function dropSpot(e) {
    const stack = document.elementsFromPoint(e.clientX, e.clientY);
    if (stack.some(x => x.id === 'bin')) return { bin: true };
    for (const x of stack) {
      const n = x.classList?.contains('board') && node(x.dataset.id);
      if (n && !act.ids.has(n.id) && shelf.has(n.to) && n.to !== board.id) return { board: n.to, card: n.id };
    }
    return {};
  }
  function showDrop(spot) {
    $('bin').classList.toggle('hot', !!spot?.bin);
    for (const [id, x] of els) x.card.classList.toggle('target', id === spot?.card);
  }
  const under = e => {
    const t = document.elementFromPoint(e.clientX, e.clientY);
    return t?.closest('[data-pin]')?.dataset.pin || t?.closest('.card')?.dataset.id || null;
  };
  function startMove(e, ids) {
    // picked-up papers go on top of the pile
    nodes = [...nodes.filter(n => !ids.has(n.id)), ...nodes.filter(n => ids.has(n.id))];
    act = { type: 'move', ids: new Set(ids), at: toWorld(act.sx, act.sy), from: new Map(nodes.filter(n => ids.has(n.id)).map(n => [n.id, { x: n.x, y: n.y }])), px: e.clientX };
    nodes.forEach(drawNode);
    bar.hidden = true;
  }
  function startString(e, id, rehang = null, end = null) {
    const s = buildString();
    s.g.setAttribute('class', `string c-${rehang ? link(rehang).color : stringColor}`);
    s.g.style.pointerEvents = 'none';
    s.paths[5].style.pointerEvents = 'none';
    act = { type: 'string', from: id, s, rehang, end, sx: e.clientX, sy: e.clientY, armed: false };
    if (rehang) drawLink(link(rehang));
    stage.classList.add('stringing');
    bar.hidden = true;           // it could be sitting on the paper you're aiming for
    els.get(id).pin.classList.add('live');
    moveString(e);
  }
  function moveString(e) {
    const p = toWorld(e.clientX, e.clientY), over = under(e);
    act.over = over !== act.from ? over : null;
    for (const [id, x] of els) x.card.classList.toggle('target', id === act.over);
    layString(act.s, node(act.from), act.over ? node(act.over) : p, 'loose');
  }
  function endString(e) {
    const { from, over, rehang, end } = act;
    cancelAct();
    if (!e) return;
    if (rehang) {
      const l = link(rehang);
      if (over && over !== l[end]) {
        if (links.some(o => o !== l && [o.a, o.b].includes(over) && [o.a, o.b].includes(from))) toast('Those two are already tied together.');
        else { l[end] = over; commit(); }
      }
      return select([], rehang);
    }
    if (over) {
      const before = links.length, l = tie(from, over);
      if (links.length > before) commit();
      select([], l.id);
    } else if (under(e) !== from && e.target.closest?.('#stage')) {
      const p = toWorld(e.clientX, e.clientY), n = addNode('sticky', p.x, p.y);
      tie(from, n.id);
      commit(); edit(n.id);
    }
  }
  function cancelAct() {
    if (act?.type === 'string') {
      act.s.g.remove();
      stage.classList.remove('stringing');
      els.get(act.from)?.pin.classList.remove('live');
      els.forEach(x => x.card.classList.remove('target'));
      const l = link(act.rehang);
      act.rehang = null;
      if (l) drawLink(l);
    }
    showDrop(null);
    if (act?.type === 'move') for (const n of nodes) if (act.from.has(n.id)) Object.assign(n, act.from.get(n.id));
    if (act?.type === 'size') node(act.id).w = act.was;
    if (act?.type === 'pad' && act.made) nodes = nodes.filter(n => n.id !== act.made);
    marquee.hidden = true;
    stage.classList.remove('panning');
    act = null;
  }

  stage.addEventListener('pointerdown', e => {
    justDragged = false;
    fingers.set(e.pointerId, e);
    if (act?.type === 'string' && act.armed) { moveString(e); return endString(e); }
    if (fingers.size === 2 && (!act || act.type === 'pan')) {
      const [a, b] = [...fingers.values()];
      act = { type: 'pinch', d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: view.z, mx: (a.clientX + b.clientX) / 2, my: (a.clientY + b.clientY) / 2 };
      return;
    }
    if (act || (e.button !== 0 && e.button !== 1)) return;
    const pin = e.target.closest('[data-pin]'), card = e.target.closest('.card'), line = e.target.closest('[data-link]');
    const grip = e.target.closest('[data-grip]');
    if (e.button === 1) e.preventDefault();
    else if (grip) {
      const l = link(line.dataset.link), end = grip.dataset.grip;
      e.preventDefault();
      return startString(e, end === 'a' ? l.b : l.a, l.id, end);
    }
    else if (pin) { e.preventDefault(); stopEditing(); return startString(e, pin.dataset.pin); }
    else if (e.target.closest('.size')) {
      const n = node(card.dataset.id);
      e.preventDefault(); stopEditing();
      act = { type: 'size', id: n.id, was: n.w, w: els.get(n.id).card.offsetWidth, sx: e.clientX };
      return;
    }
    else if (card) {
      const id = card.dataset.id;
      if (editing === id) return;            // let the caret work
      stopEditing();
      if (e.shiftKey) {
        e.preventDefault();
        sel.has(id) ? sel.delete(id) : sel.add(id);
        selLink = null;
        return render();
      }
      if (!sel.has(id)) select([id]);
      if (e.target.closest('video[controls]')) return;   // the scrubber needs the drag
      act = { type: 'press', id, sx: e.clientX, sy: e.clientY };
      return;
    }
    else if (line) {
      e.preventDefault();
      // a string across a paper: a click means the string, a drag means the paper
      const below = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.closest('.card'))?.closest('.card');
      if (!below || line.classList.contains('tag') || editing) return select([], line.dataset.link);
      act = { type: 'press', id: below.dataset.id, line: line.dataset.link, sx: e.clientX, sy: e.clientY };
      return;
    }

    stopEditing();
    if (e.shiftKey && e.button === 0) {
      act = { type: 'box', sx: e.clientX, sy: e.clientY, had: new Set(sel) };
    } else {
      act = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false, clear: e.button === 0 };
      stage.classList.add('panning');
    }
    document.activeElement?.blur();
  });

  addEventListener('pointerdown', () => document.body.classList.add('busy'), true);
  for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => document.body.classList.remove('busy'), true);
  addEventListener('pointermove', e => {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, e);
    if (!act) return;
    const far = Math.hypot(e.clientX - act.sx, e.clientY - act.sy) > 5;
    if (act.type === 'press' && far) {
      if (act.line && !sel.has(act.id)) select([act.id]);
      startMove(e, sel);
    }
    else if (act.type === 'pad' && !act.made && far) {
      const p = toWorld(act.sx, act.sy), n = addNode(act.make.type, p.x, p.y, act.make);
      const { make: m } = act;
      sel = new Set([n.id]); selLink = null;
      startMove(e, sel);
      act.made = n.id; act.fromPad = m;
    }
    if (act.type === 'move') {
      const p = toWorld(e.clientX, e.clientY);
      for (const n of nodes) if (act.from.has(n.id)) {
        const f = act.from.get(n.id);
        n.x = f.x + p.x - act.at.x; n.y = f.y + p.y - act.at.y;
      }
      showDrop(dropSpot(e));
      push(act.ids, e.clientX - act.px);
      act.px = e.clientX;
      redrawMoved(act.ids);
    } else if (act.type === 'size') {
      const n = node(act.id);
      n.w = Math.round(Math.min(640, Math.max(110, act.w + 2 * (e.clientX - act.sx) / view.z)));
      drawNode(n);
      placeBar();
    } else if (act.type === 'string') moveString(e);
    else if (act.type === 'pan') {
      if (far) act.moved = true;
      if (act.moved) { view.x = act.vx + e.clientX - act.sx; view.y = act.vy + e.clientY - act.sy; drawView(); }
    } else if (act.type === 'pinch' && fingers.size === 2) {
      const [a, b] = [...fingers.values()], mx = (a.clientX + b.clientX) / 2, my = (a.clientY + b.clientY) / 2;
      view.x += mx - act.mx; view.y += my - act.my;
      act.mx = mx; act.my = my;
      zoomAt(mx, my, act.z * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / act.d);
    } else if (act.type === 'box') {
      const l = Math.min(e.clientX, act.sx), t = Math.min(e.clientY, act.sy), w = Math.abs(e.clientX - act.sx), h = Math.abs(e.clientY - act.sy);
      Object.assign(marquee.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: h + 'px' });
      marquee.hidden = false;
      const a = toWorld(l, t), b = toWorld(l + w, t + h), area = { l: a.x, t: a.y, r: b.x, b: b.y };
      sel = new Set(act.had); selLink = null;
      for (const n of nodes) if (hits(area, box(n))) sel.add(n.id);
      nodes.forEach(drawNode);
    }
  });

  addEventListener('pointerup', e => {
    fingers.delete(e.pointerId);
    if (!act) return;
    const a = act;
    if (a.type === 'string') {
      if (a.armed) return;
      // a click without a drag leaves the string in your hand until the next click
      if (Math.hypot(e.clientX - a.sx, e.clientY - a.sy) < 6) { a.armed = true; return; }
      return endString(e);
    }
    if (a.type === 'move') {
      const spot = dropSpot(e);
      justDragged = true;
      showDrop(null);
      if (spot.bin && !a.fromPad) {
        act = null;
        sel = new Set(a.ids); selLink = null;
        return removeSelected();
      }
      if ((spot.board || e.clientY > opening().b) && !a.fromPad) {     // put them back, then hand them over
        cancelAct(); render();
        return spot.board && sendTo(spot.board, a.ids);
      }
    }
    if (a.type === 'move' && a.fromPad && e.clientY > opening().b) {   // put back on the ledge
      act = null;
      nodes = nodes.filter(n => n.id !== a.made); sel.clear();
      return render();
    }
    act = null;
    stage.classList.remove('panning');
    marquee.hidden = true;
    if (a.type === 'move') {
      commit(); render();
      if (a.fromPad) begin(node(a.made));
    }
    else if (a.type === 'size') { if (node(a.id).w !== a.was) commit(); render(); }
    else if (a.type === 'pan') { a.moved ? save() : a.clear && select(); }
    else if (a.type === 'press' && a.line) select([], a.line);
    else if (a.type === 'press') { if (sel.size > 1) select([a.id]); }
    else if (a.type === 'box') render();
  });
  addEventListener('pointercancel', e => {
    fingers.delete(e.pointerId);
    if (!act) return;
    const made = act.made;
    cancelAct();
    if (made) nodes = nodes.filter(n => n.id !== made);
    sel = new Set([...sel].filter(node));
    render();
  });

  stage.addEventListener('dblclick', e => {
    if (e.target.closest('button, video[controls], [data-grip]')) return;
    if (e.shiftKey || act || e.target.closest('[data-pin], .size')) return;
    const card = e.target.closest('.card'), line = e.target.closest('[data-link]');
    if (card) {
      const n = node(card.dataset.id);
      return e.target.closest('.text') && n.type !== 'board' ? edit(n.id) : open(n);
    }
    if (line) { select([], line.dataset.link); return bar.querySelector('input')?.focus(); }
    const p = toWorld(e.clientX, e.clientY), n = addNode('sticky', p.x, p.y);
    commit(); edit(n.id);
  });
  // Enter or double-click: do the obvious thing for this kind of paper
  function open(n) {
    if (n.type === 'board') return shelf.has(n.to) ? openBoard(n.to, true) : chooseBoard(n);
    if (n.type === 'photo' && !n.media) return pickMedia(n.id);
    if (n.type === 'link' && !n.url) { select([n.id]); return bar.querySelector('input')?.focus(); }
    edit(n.id);
  }
  // a paper that has just been put up
  function begin(n) {
    if (n.type === 'photo') return;
    if (n.type === 'board') return chooseBoard(n);
    open(n);
  }
  function put(spec) {
    stopEditing();
    if (spec.type === 'photo') return pickMedia();
    const n = addAtMiddle(spec.type, spec);
    commit(); select([n.id]); begin(n);
  }

  stage.addEventListener('wheel', e => {
    e.preventDefault();
    if (act) return;
    const step = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
    zoomAt(e.clientX, e.clientY, view.z * Math.exp(-Math.max(-240, Math.min(240, step)) * (e.ctrlKey ? 0.008 : 0.0013)));
  }, { passive: false });

  // strings fade over the paper you're reading or writing on
  let reading = null;
  function quiet(id) {
    if (id === reading) return;
    reading = id;
    for (const l of links) lines.get(l.id)?.g.classList.toggle('quiet', !!id && (l.a === id || l.b === id));
  }
  stage.addEventListener('pointerover', e => {
    if (act) return;
    // look through the stack: the pointer may be on a string lying across the paper
    const card = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.closest('.card'))?.closest('.card');
    quiet(editing || card?.dataset.id || null);
  });
  stage.addEventListener('pointerleave', () => quiet(editing));

  // ---------- keyboard ----------
  addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (document.querySelector('dialog[open]')) return;
    if (!$('menu').hidden) { if (e.key === 'Escape') { e.preventDefault(); closeMenu(); } return; }
    if (e.key === 'Escape') {
      if (act) { const made = act.made; cancelAct(); if (made) { nodes = nodes.filter(n => n.id !== made); sel.clear(); } return render(); }
      if (editing) return stopEditing();
      if (document.activeElement !== document.body) document.activeElement.blur();
      return select();
    }
    if (editing && e.key === 'Tab') { e.preventDefault(); return branch(editing); }
    if (mod && k === 's') { e.preventDefault(); return e.shiftKey ? does.share() : does.save(); }
    if (mod && k === 'o') { e.preventDefault(); return does.open(); }
    if (mod && k === 'k') { e.preventDefault(); stopEditing(); return boardMenu(); }
    if (e.key === 'F2') { e.preventDefault(); stopEditing(); return rename(); }
    if (editing || act || e.target.closest?.('input')) return;
    if (mod && k === 'z') { e.preventDefault(); return e.shiftKey ? travel(redos, undos) : travel(undos, redos); }
    if (mod && k === 'y') { e.preventDefault(); return travel(redos, undos); }
    if (mod && k === 'a') { e.preventDefault(); return select(nodes.map(n => n.id)); }
    if (mod && k === 'd') { e.preventDefault(); return sel.size && copySelected(); }
    if (mod && k === 'm') { e.preventDefault(); return sel.size && moveMenu(bar); }
    if (mod && e.key.startsWith('Arrow')) { e.preventDefault(); return hop(e.key); }
    if (mod || e.altKey) return;
    if (e.target.closest?.('button') && (e.key === 'Enter' || e.key === ' ' || e.key === 'Tab')) return;
    const focused = document.activeElement?.closest?.('.card')?.dataset.id;
    const digit = /^Digit([1-6])$/.exec(e.code)?.[1];
    const papers = { n: { type: 'sticky', color: 'yellow' }, i: { type: 'index' }, t: { type: 'tape' }, p: { type: 'photo' }, w: { type: 'link' }, b: { type: 'board' } };
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelected(); }
    else if (e.key === 'Tab' && sel.size === 1) { e.preventDefault(); branch([...sel][0]); }
    else if (e.key === 'Enter' && selLink) { e.preventDefault(); bar.querySelector('input')?.focus(); }
    else if (e.key === 'Enter' && (sel.size === 1 || focused)) { e.preventDefault(); open(node(focused && !sel.size ? focused : [...sel][0])); }
    else if (e.key === ' ' && focused) { e.preventDefault(); select([focused]); }
    else if (digit) paint(digit - 1, e.shiftKey);
    else if (e.key === '?') does.help();
    else if (e.key === '0') fit();
    else if (e.key === '+' || e.key === '=') does.in();
    else if (e.key === '-') does.out();
    else if (e.key === '[' || e.key === ']') step(e.key === ']' ? 1 : -1);
    else if (e.key === ',' && trail.length) goBack();
    else if (k === 'l' && sel.size > 1) tieSelected();
    else if (papers[k] && !e.repeat) { e.preventDefault(); put(papers[k]); }
    else if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      const d = e.shiftKey ? 40 : 10;
      const dx = { ArrowLeft: -d, ArrowRight: d }[e.key] || 0, dy = { ArrowUp: -d, ArrowDown: d }[e.key] || 0;
      if (!sel.size) { view.x -= dx * 6; view.y -= dy * 6; drawView(); return save(); }
      for (const n of nodes) if (sel.has(n.id)) { n.x += dx; n.y += dy; }
      redrawMoved(sel); placeBar(); commit('nudge');
    }
  });
  // 1-6: paper colour. Shift: pin colour. On a string, its colour. Nothing selected: the spool.
  function paint(i, shift) {
    if (selLink) link(selLink).color = COLORS[i];
    else if (sel.size) nodes.forEach(n => { if (sel.has(n.id)) shift ? n.pin = COLORS[i] : n.color = PAPERS[i]; });
    else return $('spools').children[i].click();
    commit(); render();
  }
  // Ctrl + arrow: select the nearest paper that way
  function hop(arrow) {
    const flat = arrow === 'ArrowLeft' || arrow === 'ArrowRight', sign = arrow === 'ArrowRight' || arrow === 'ArrowDown' ? 1 : -1;
    const from = node([...sel][0]) || (() => { const m = middle(); return toWorld(m.x, m.y); })();
    let best = null, least = Infinity;
    for (const n of nodes) {
      const ahead = (flat ? n.x - from.x : n.y - from.y) * sign, aside = Math.abs(flat ? n.y - from.y : n.x - from.x);
      if (n !== from && ahead > 5 && ahead + aside * 2 < least) { least = ahead + aside * 2; best = n; }
    }
    if (best) { select([best.id]); reveal(best); }
  }

  // ---------- selection strip ----------
  function drawBar() {
    // rebuilding would steal focus from the label box mid-word
    const about = selLink || [...sel].join();
    if (bar.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && bar.dataset.for === about) return placeBar();
    bar.replaceChildren();
    bar.dataset.for = about;
    const chosen = nodes.filter(n => sel.has(n.id));
    bar.hidden = !selLink && !chosen.length;
    if (bar.hidden) return;
    const btn = (label, fn) => { const b = make('button', '', bar); b.textContent = label; b.onclick = () => fn(b); };
    const dots = (list, kind, now, fn) => list.forEach(c => {
      const b = make('button', `dot ${kind === 'paper' ? 'paper p-' : 'c-'}${c}`, bar);
      make('i', '', b);
      b.title = `${c[0].toUpperCase() + c.slice(1)} ${kind}`;
      b.setAttribute('aria-label', b.title);
      b.setAttribute('aria-pressed', now === c);
      b.onclick = () => { fn(c); commit(); render(); };
    });
    if (selLink) {
      const l = link(selLink);
      dots(COLORS, 'string', l.color, c => l.color = c);
      make('hr', '', bar);
      const i = make('input', '', bar);
      i.placeholder = 'Label'; i.maxLength = 60; i.value = l.label;
      i.setAttribute('aria-label', 'String label');
      i.oninput = () => { l.label = i.value; drawLink(l); };
      i.onchange = () => { if (link(l.id) === l) commit(); };
      i.onkeydown = e => { if (e.key === 'Enter') i.blur(); };
      btn('Cut string', removeSelected);
    } else {
      const same = key => chosen.every(n => n[key] === chosen[0][key]) ? chosen[0][key] : null;
      if (chosen.some(n => !['photo', 'video', 'board'].includes(n.type))) { dots(PAPERS, 'paper', same('color'), c => chosen.forEach(n => n.color = c)); make('hr', '', bar); }
      dots(COLORS, 'pin', same('pin'), c => chosen.forEach(n => n.pin = c));
      make('hr', '', bar);
      if (chosen.length > 1) btn('Tie together', tieSelected);
      const n = chosen.length === 1 ? chosen[0] : null;
      if (n?.type === 'link' || (n?.type === 'video' && n.url)) {
        const i = make('input', 'address', bar);
        i.placeholder = 'Paste a web address'; i.value = n.url; i.inputMode = 'url';
        i.setAttribute('aria-label', 'Web address');
        i.onchange = () => {
          const spec = fromUrl(i.value.trim()), m = node(n.id);
          if (!m || i.value.trim() === m.url) return;
          if (!spec) return toast('That does not look like a web address.');
          Object.assign(m, spec); commit(); i.blur(); render();
        };
        i.onkeydown = e => { if (e.key === 'Enter') i.blur(); };
        if (n.url) btn('Open', () => visit(n.url));
      }
      if (n?.type === 'photo') btn(n.media ? 'Change' : 'Choose file', () => pickMedia(n.id));
      if (n?.type === 'board') { if (shelf.has(n.to)) btn('Open board', () => openBoard(n.to, true)); btn('Change board', b => chooseBoard(n, b)); }
      btn('Move to…', b => moveMenu(b));
      btn('Copy', copySelected);
      btn('Take down', removeSelected);
    }
    placeBar();
  }
  function placeBar() {
    if (bar.hidden) return;
    const o = opening();
    let x, top, bottom;
    if (selLink) {
      // clear of the whole string, so both grips stay reachable
      const l = link(selLink), c = curve(node(l.a), node(l.b), l.id), ys = [...c.ends, c.mid].map(p => p.y * view.z + view.y);
      x = c.mid.x * view.z + view.x; top = Math.min(...ys) - 18; bottom = Math.max(...ys) + 18;
    } else {
      const bs = nodes.filter(n => sel.has(n.id)).map(box);
      if (!bs.length) return;
      x = (Math.min(...bs.map(b => b.l)) + Math.max(...bs.map(b => b.r))) / 2 * view.z + view.x;
      top = Math.min(...bs.map(b => b.t)) * view.z + view.y; bottom = Math.max(...bs.map(b => b.b)) * view.z + view.y;
    }
    const w = bar.offsetWidth, h = bar.offsetHeight;
    let y = bottom + 20;
    if (y + h > o.b - 8) y = top - h - 24;
    bar.style.left = Math.max(o.l + 4, Math.min(o.r - w - 4, x - w / 2)) + 'px';
    bar.style.top = Math.max(o.t + 4, Math.min(o.b - h - 8, y)) + 'px';
  }

  // ---------- ledge ----------
  const stickies = make('div', 'stickies');
  function pad(parent, label, cls, spec) {
    const b = make('button', `pad ${cls} p-${spec.color}`, parent);
    make('i', '', b);
    if (label) make('span', '', b).textContent = label;
    b.title = 'Drag onto the board, or click';
    let dragged = false;
    b.addEventListener('pointerdown', e => {
      if (e.button || act) return;
      stopEditing();
      dragged = false;
      act = { type: 'pad', make: spec, sx: e.clientX, sy: e.clientY };
      const watch = ev => { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 5) dragged = true; };
      addEventListener('pointermove', watch);
      addEventListener('pointerup', () => removeEventListener('pointermove', watch), { once: true });
      b.releasePointerCapture?.(e.pointerId);
    });
    b.onclick = () => {
      if (dragged) { dragged = false; return; }
      put(spec);
    };
    return b;
  }
  for (const c of PAPERS.slice(0, 5)) {
    pad(stickies, c[0].toUpperCase() + c.slice(1), '', { type: 'sticky', color: c }).setAttribute('aria-label', `${c} sticky note`);
  }
  $('pads').append(stickies);
  pad($('pads'), 'Index card', 'index-pad', { type: 'index', color: 'white' });
  pad($('pads'), 'Photo, video', 'photo-pad', { type: 'photo', color: 'white' });
  pad($('pads'), 'Tape label', 'tape-pad', { type: 'tape', color: 'white' });
  pad($('pads'), 'Web link', 'link-pad', { type: 'link', color: 'white' });
  pad($('pads'), 'Board', 'board-pad', { type: 'board', color: 'white' });

  for (const c of COLORS) {
    const b = make('button', `spool c-${c}`, $('spools'));
    make('i', '', b);
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', c === stringColor);
    b.title = `${c[0].toUpperCase() + c.slice(1)} string`;
    b.setAttribute('aria-label', b.title);
    b.onclick = () => {
      stringColor = c;
      for (const o of $('spools').children) o.setAttribute('aria-checked', o === b);
    };
  }

  const does = {
    undo: () => travel(undos, redos), redo: () => travel(redos, undos), fit,
    in: () => { const m = middle(); zoomAt(m.x, m.y, view.z * 1.25); },
    out: () => { const m = middle(); zoomAt(m.x, m.y, view.z / 1.25); },
    help: () => $('help').showModal(),
    boards: () => boardMenu(), back: () => goBack(), bin: () => removeSelected(), share: () => shareSheet(),
    open: () => pickBoardFile(),
    clear() {
      if (!nodes.length) return;
      stopEditing();
      nodes = []; links = []; sel.clear(); selLink = null;
      commit(); render();
      toast('Board cleared.', ['Undo', () => travel(undos, redos)]);
    },
    save: () => saveFile(),
  };
  addEventListener('click', e => does[e.target.closest('[data-do]')?.dataset.do]?.());
  // a mouse wheel should reach the far end of the ledge on small windows
  $('ledge').addEventListener('wheel', e => { $('ledge').scrollLeft += e.deltaY || e.deltaX; }, { passive: true });

  // ---------- boards ----------
  async function openBoard(id, remember = false) {
    if (id === board.id) return;
    stopEditing();
    const doc = await Store.board(id);
    if (!doc) return toast('That board is not here any more.');
    await fetchMedia(doc);
    if (timer) flush();
    if (board.id) {
      rolls.set(board.id, { undos, redos });
      if (remember) trail.push(board.id);
    }
    if (act) cancelAct();
    hang(doc);
    Store.setCurrent(id).catch(() => {});
  }
  // put a board on the wall
  function hang(doc) {
    els.forEach(e => { e.card.remove(); e.pin.remove(); }); els.clear();
    lines.forEach(l => { l.g.remove(); l.tag.remove(); }); lines.clear();
    board = { id: doc.id, made: doc.made };
    nodes = doc.nodes.map(n => ({ ...n })); links = doc.links.map(l => ({ ...l }));
    shelf.set(doc.id, doc);
    sel.clear(); selLink = null; reading = null; mergeKey = null;
    ({ undos, redos } = rolls.get(doc.id) || { undos: [], redos: [] });
    $('title').value = doc.title;
    named();
    last = snap();
    render(); history();
    if (doc.view) { view = { ...doc.view }; drawView(); } else fit();
  }
  function named() {
    document.title = $('title').value + ' · Thought Board';
    trail = trail.filter(id => shelf.has(id));
    const from = shelf.get(trail.at(-1));
    $('back').hidden = !from;
    $('back').textContent = from ? '‹ ' + from.title : '';
  }
  function goBack() {
    const id = trail.pop();
    if (id) openBoard(id).then(named);
  }
  function step(by) {
    const all = [...shelf.values()].sort((a, b) => a.made - b.made), i = all.findIndex(b => b.id === board.id);
    if (all.length > 1) openBoard(all[(i + by + all.length) % all.length].id);
  }
  const rename = () => { $('title').focus(); $('title').select(); };
  function freeTitle(want) {
    const taken = new Set([...shelf.values()].map(b => b.title));
    let t = want;
    for (let i = 2; taken.has(t); i++) t = `${want.slice(0, 54)} (${i})`;
    return t;
  }
  async function newBoard() {
    const doc = { id: uid(), made: Date.now(), title: freeTitle('Untitled board'), view: null, nodes: [], links: [] };
    await Store.putBoard(doc);
    shelf.set(doc.id, doc);
    return doc.id;
  }
  async function copyBoard(id) {
    if (timer) await flush();
    const doc = { ...await Store.board(id), id: uid(), made: Date.now() };
    doc.title = freeTitle(doc.title);
    await Store.putBoard(doc);
    shelf.set(doc.id, doc);
    render();
  }
  async function deleteBoard(id) {
    if (id === board.id && timer) await flush();
    const doc = shelf.get(id);
    shelf.delete(id);
    if (id === board.id) {
      const next = [...shelf.values()].sort((a, b) => a.made - b.made)[0]?.id || await newBoard();
      await openBoard(next);
    }
    await Store.dropBoard(id);
    named(); render();
    toast(`Deleted “${doc.title}”.`, ['Undo', async () => {
      await Store.putBoard(doc);
      shelf.set(id, doc);
      render();
      openBoard(id);
    }]);
  }

  // ---------- menus ----------
  const menu = $('menu');
  let menuFrom = null;
  function openMenu(near, title, build) {
    menuFrom = document.activeElement;
    menu.replaceChildren();
    make('h2', '', menu).textContent = title;
    build(make('div', 'rows', menu));
    menu.hidden = false;
    const a = near.getBoundingClientRect(), o = opening();
    menu.style.left = Math.max(o.l + 6, Math.min(o.r - menu.offsetWidth - 6, a.left + a.width / 2 - menu.offsetWidth / 2)) + 'px';
    menu.style.top = Math.max(o.t + 6, Math.min(o.b - menu.offsetHeight - 6, a.bottom + 8)) + 'px';
    menu.querySelector('button')?.focus({ preventScroll: true });
  }
  function closeMenu() { menu.hidden = true; if (menuFrom?.isConnected) menuFrom.focus({ preventScroll: true }); }
  addEventListener('pointerdown', e => { if (!menu.hidden && !menu.contains(e.target)) menu.hidden = true; }, true);
  menu.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...menu.querySelectorAll('button')], i = all.indexOf(document.activeElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus();
  });
  const item = (parent, label, fn, cls = '') => {
    const b = make('button', cls, parent);
    b.textContent = label;
    b.onclick = () => { closeMenu(); fn(); };
    return b;
  };
  async function refreshShelf() {
    if (timer) await flush();
    const all = await Store.boards();
    shelf.clear();
    all.forEach(b => shelf.set(b.id, b));
    return all;
  }
  function boardRow(parent, b, fn) {
    const row = make('div', 'row' + (b.id === board.id ? ' here' : ''), parent), main = item(row, '', fn, 'name');
    main.append(thumb(b));
    make('span', '', main).textContent = b.title;
    if (b.id === board.id) main.setAttribute('aria-current', 'true');
    return row;
  }
  async function boardMenu() {
    const all = await refreshShelf();
    openMenu($('plate'), 'Boards', rows => {
      for (const b of all) {
        const row = boardRow(rows, b, () => openBoard(b.id));
        item(row, 'Copy', () => copyBoard(b.id)).setAttribute('aria-label', `Copy board ${b.title}`);
        item(row, 'Delete', () => deleteBoard(b.id)).setAttribute('aria-label', `Delete board ${b.title}`);
      }
      const foot = make('div', 'foot', menu);
      item(foot, 'New board', async () => { await openBoard(await newBoard()); rename(); }, 'main');
      item(foot, 'Rename', rename);
      item(foot, 'Clear board', does.clear);
      item(foot, 'Open file…', does.open);
      item(foot, 'Save file', does.save);
      if (all.length > 1) item(foot, 'Save all boards', () => saveFile(all.map(b => b.id)));
    });
  }
  // pick a board other than this one, or start a new one
  async function askBoard(near, title, fn) {
    const all = await refreshShelf();
    openMenu(near, title, rows => {
      for (const b of all) if (b.id !== board.id) boardRow(rows, b, () => fn(b.id));
      item(make('div', 'foot', menu), 'New board', async () => fn(await newBoard()), 'main');
    });
  }
  const chooseBoard = (n, near = els.get(n.id).card) => askBoard(near, 'Link to which board?', id => {
    const m = node(n.id);
    if (m) { m.to = id; commit(); render(); }
  });
  const moveMenu = near => { const ids = new Set(sel); askBoard(near, 'Move to which board?', id => sendTo(id, ids)); };

  // ---------- board files ----------
  // these boards plus every board they lead to, so no link arrives broken
  function withLinked(ids) {
    const found = new Set(ids);
    for (const id of found) for (const n of shelf.get(id)?.nodes || []) if (n.type === 'board' && shelf.has(n.to)) found.add(n.to);
    return [...found].map(id => shelf.get(id)).filter(Boolean);
  }
  async function mediaOf(boards) {
    const out = new Map();
    for (const b of boards) for (const n of b.nodes) if (n.media && !out.has(n.media)) {
      const blob = media.get(n.media)?.blob || await Store.media(n.media);
      if (blob) out.set(n.media, blob);
    }
    return out;
  }
  const fileType = [{ description: 'Thought Board', accept: { 'application/x-corkboard': [Files.EXT] } }];
  const onDiskAs = new Map();    // board id -> { handle, ids }: Ctrl+S again writes the same file
  async function saveFile(ids = null) {
    stopEditing();
    await refreshShelf();
    const known = !ids && onDiskAs.get(board.id);
    const boards = withLinked(ids || known?.ids || [board.id]), title = ids ? 'All boards' : $('title').value;
    let handle = known?.handle;
    try {
      if (!handle && window.showSaveFilePicker) handle = await showSaveFilePicker({ suggestedName: Files.fileName(title, Files.EXT), types: fileType });
      const blob = Files.encode(boards, await mediaOf(boards));
      if (!handle) return Files.download(blob, Files.fileName(title, Files.EXT));
      const w = await handle.createWritable();
      await w.write(blob); await w.close();
      if (!ids) onDiskAs.set(board.id, { handle, ids: boards.map(b => b.id) });
      toast(`Saved ${handle.name}.`);
    } catch (e) {
      if (e.name === 'AbortError') return;
      onDiskAs.delete(board.id);
      toast('That file could not be written. Try saving again.');
    }
  }
  async function pickBoardFile() {
    if (!window.showOpenFilePicker) return $('pick-board').click();
    let handle;
    try { [handle] = await showOpenFilePicker({ types: [{ description: 'Thought Board', accept: { 'application/x-corkboard': [Files.EXT], 'application/json': ['.json'] } }] }); } catch { return; }
    const ids = await openFile(await handle.getFile());
    if (ids && handle.name.endsWith(Files.EXT)) onDiskAs.set(ids[0], { handle, ids });
  }
  async function openFile(file) {
    let got;
    try { got = await Files.decode(file); if (!got.boards.length) throw 0; }
    catch { toast('That file is not a saved board.'); return null; }
    try {
      const ids = await adopt(got);
      await openBoard(ids[0]);
      toast(ids.length > 1 ? `Opened ${ids.length} boards.` : `Opened “${$('title').value}”.`);
      return ids;
    } catch { toast('There is not enough room in this browser to open that file.'); return null; }
  }
  // Add boards from outside as new ones. Never touches a board you already have.
  async function adopt({ boards, media: blobs }) {
    await refreshShelf();
    const newMedia = new Map(), newId = new Map(boards.map(b => [b.id, uid()]));
    for (const [id, blob] of blobs) { const k = uid(); await Store.putMedia(k, blob); newMedia.set(id, k); }
    let made = Date.now();
    for (const b of boards) {
      const doc = { ...b, id: newId.get(b.id), made: made++, title: freeTitle(b.title),
        nodes: b.nodes.map(n => ({ ...n, media: n.media && (newMedia.get(n.media) || 'missing'), to: n.to && (newId.get(n.to) || 'missing') })) };
      await Store.putBoard(doc);
      shelf.set(doc.id, doc);
    }
    return [...newId.values()];
  }
  $('pick-board').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openFile(f); };
  $('title').onchange = () => { $('title').value = $('title').value.trim() || last.title; commit(); named(); };
  $('title').onkeydown = e => {
    if (e.key === 'Enter') e.target.blur();
    if (e.key === 'Escape') { e.target.value = last.title; e.target.blur(); }
  };

  // ---------- sharing ----------
  // Where this site is hosted. Empty if it isn't.
  const HOME = 'https://pymite-thought-board.vercel.app/';
  // A hosted copy links to itself. A copy on disk, or a shared page, has to point at the real site.
  const linkBase = () => location.protocol === 'file:' || guest === 'page' ? HOME : location.origin + location.pathname;
  async function shareSheet() {
    stopEditing();
    await refreshShelf();
    const sheet = $('share'), linked = withLinked([board.id]).length - 1;
    $('share-linked').hidden = !linked;
    $('share-linked-label').textContent = linked === 1 ? 'Include the 1 board it links to' : `Include the ${linked} boards it links to`;
    const home = linkBase();
    const has = nodes.filter(n => n.media).length;
    $('share-link-note').textContent = !home
      ? 'Links work once Thought Board is on a website. This copy is running from your computer, so send the web page instead.'
      : 'The whole board travels inside the link. Nothing is uploaded.' + (has ? ` The link leaves out ${has === 1 ? 'the photo or file' : `the ${has} photos and files`} on this board.` : '');
    sheet.querySelector('[data-share=link]').disabled = !home;
    sheet.showModal();
  }
  const sending = {
    async file(boards, title) { return [Files.encode(boards, await mediaOf(boards)), Files.fileName(title, Files.EXT)]; },
    async page(boards, title) { return [await Files.toPage(boards, await mediaOf(boards)), Files.fileName(title, '.html')]; },
    async picture(_, title) {
      if (!nodes.length) throw new Error('empty');
      const bs = nodes.map(box);
      return [await Files.toPicture(world, { l: Math.min(...bs.map(b => b.l)), t: Math.min(...bs.map(b => b.t)), r: Math.max(...bs.map(b => b.r)), b: Math.max(...bs.map(b => b.b)) }, title), Files.fileName(title, '.png')];
    },
  };
  $('share').addEventListener('click', async e => {
    const b = e.target.closest('[data-share]'), kind = b?.dataset.share;
    if (!kind) return;
    const boards = $('share-all').checked ? withLinked([board.id]) : [shelf.get(board.id)], title = $('title').value;
    b.disabled = true;
    try {
      if (kind === 'link') {
        const url = linkBase() + await Files.toHash(boards);
        await navigator.clipboard.writeText(url);
        toast(url.length > 8000 ? `Link copied. At ${Math.round(url.length / 1000)},000 characters, some chat apps may cut it short; the web page is safer.` : 'Link copied.');
      } else {
        const [blob, name] = await sending[kind](boards, title), file = new File([blob], name, { type: blob.type });
        // phones and tablets: hand it straight to the share sheet
        if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title });
        else { Files.download(blob, name); toast(`${name} is in your downloads.`); }
      }
      $('share').close();
    } catch (err) {
      if (err.name !== 'AbortError') toast(err.message === 'empty' ? 'Pin something up first.' : kind === 'link' ? 'The link could not be copied.' : 'That could not be made in this browser.');
      $('share').close();
    } finally { b.disabled = false; }
  });

  // ---------- drop + paste ----------
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => {
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    if (!files.length) {
      const spec = fromUrl(e.dataTransfer.getData('text/uri-list').split('\n')[0]);
      if (!spec) return;
      const p = toWorld(e.clientX, e.clientY), n = addNode(spec.type, p.x, p.y, spec);
      commit(); return select([n.id]);
    }
    addFiles(files, toWorld(e.clientX, e.clientY));
  });
  addEventListener('paste', e => {
    if (editing || e.target.closest?.('input')) return;
    const files = [...e.clipboardData.files];
    if (files.length) { e.preventDefault(); return addFiles(files); }
    const cork = e.clipboardData.getData(CLIP);
    if (cork) {
      e.preventDefault();
      let group;
      try { group = Store.clean(JSON.parse(cork)); } catch { return; }
      const b = extent(group.nodes), m = middle(), p = toWorld(m.x, m.y), shift = pasted++ % 6 * 30;
      return fetchMedia(group).then(() => land(lift(new Set(group.nodes.map(n => n.id)), group), p.x - (b.l + b.r) / 2 + shift, p.y - (b.t + b.b) / 2 + shift));
    }
    const text = e.clipboardData.getData('text/plain').trim();
    if (!text) return;
    e.preventDefault();
    const spec = /\s/.test(text) ? null : fromUrl(text);
    const n = spec ? addAtMiddle(spec.type, spec) : addAtMiddle('sticky', { text: text.slice(0, 20000) });
    commit(); select([n.id]);
  });
  // copy and cut carry papers between boards, and between tabs
  const CLIP = 'application/x-corkboard';
  let pasted = 0;
  for (const kind of ['copy', 'cut']) addEventListener(kind, e => {
    if (editing || !sel.size || e.target.closest?.('input') || !getSelection().isCollapsed) return;
    e.preventDefault();
    const group = lift(sel);
    e.clipboardData.setData(CLIP, JSON.stringify(group));
    e.clipboardData.setData('text/plain', group.nodes.map(n => [n.text, n.url].filter(Boolean).join('\n')).join('\n\n'));
    pasted = 0;
    if (kind === 'cut') removeSelected();
  });
  addEventListener('resize', () => placeBar());

  // ---------- go ----------
  async function visitAs(kind, got) {
    guest = kind;
    Store.useMemory();
    for (const [id, blob] of got.media) await Store.putMedia(id, blob);
    for (const b of got.boards) { await Store.putBoard(b); shelf.set(b.id, b); }
    await fetchMedia(got.boards[0]);
    hang({ ...got.boards[0], view: null });
    $('guest').hidden = false;
    $('guest-keep').textContent = kind === 'link' ? 'Keep a copy' : 'Save as a board file';
    $('guest-keep').onclick = async () => {
      if (kind === 'page') return saveFile();
      const all = await refreshShelf(), kept = { boards: withLinked([all[0].id]), media: await mediaOf(all) };
      guest = null;
      Store.useDisk();
      shelf.clear(); rolls.clear(); trail = [];
      try {
        const [id] = await adopt(kept);
        window.history.replaceState(null, '', location.pathname + location.search);
        $('guest').hidden = true;
        await openBoard(id);
        toast('Kept. It is with your other boards now.');
      } catch { toast('This browser could not keep a copy. Use “Save file” instead.'); }
    };
  }
  // a second share link opened in this same tab only changes the #, so start over
  addEventListener('hashchange', () => { if (location.hash.startsWith('#b=')) location.reload(); });

  (async () => {
    await Promise.all(['16px Hand', '16px Typed', '16px Marker'].map(f => document.fonts.load(f))).catch(() => {});
    if ($('embedded')) return visitAs('page', await Files.fromPage($('embedded')));
    if (location.hash.startsWith('#b=')) {
      try { return await visitAs('link', await Files.fromHash(location.hash)); }
      catch { guest = null; Store.useDisk(); toast('That share link is damaged or was cut short.'); }
    }
    const first = async () => {
      let old = null;
      try { old = await Store.firstVersion(); } catch { /* nothing from before */ }
      return adopt(await Files.firstVersion(old || Store.starter()));
    };
    try {
      if (!(await refreshShelf()).length) await first();
      const want = await Store.current();
      await openBoard(shelf.has(want) ? want : [...shelf.keys()][0]);
      Store.sweep().catch(() => {});
    } catch {
      Store.useMemory();
      shelf.clear();
      const [id] = await first();
      await openBoard(id);
      toast('This browser is not letting Thought Board keep anything. Use “Save file” before you leave.');
    }
  })();
})();
