// Where boards live. Boards and media are kept apart, so a board stays small
// however many videos are pinned to it.
//   boards: id -> { id, made, title, view, nodes, links }
//   media:  id -> Blob
// Shared copies run on the in-memory version and never touch the saved boards.
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const Store = (() => {
  const PAPERS = ['yellow', 'pink', 'blue', 'green', 'orange', 'white'];
  const COLORS = ['red', 'blue', 'green', 'yellow', 'white', 'black'];
  const TYPES = ['sticky', 'index', 'photo', 'tape', 'video', 'audio', 'file', 'link', 'board'];

  const openDb = (name, version, setup) => new Promise((ok, no) => {
    const r = indexedDB.open(name, version);
    r.onupgradeneeded = () => setup?.(r.result);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  const ask = (d, store, mode, fn) => new Promise((ok, no) => {
    const t = d.transaction(store, mode), r = fn(t.objectStore(store));
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => no(t.error);
  });

  function onDisk() {
    let d;
    const db = () => d ||= openDb('thought-boards', 1, x => ['kv', 'boards', 'media'].forEach(s => x.createObjectStore(s)));
    return {
      get: async (s, k) => ask(await db(), s, 'readonly', o => o.get(k)),
      all: async s => ask(await db(), s, 'readonly', o => o.getAll()),
      keys: async s => ask(await db(), s, 'readonly', o => o.getAllKeys()),
      put: async (s, k, v) => ask(await db(), s, 'readwrite', o => o.put(v, k)),
      del: async (s, k) => ask(await db(), s, 'readwrite', o => o.delete(k)),
    };
  }
  function inMemory() {
    const m = { kv: new Map(), boards: new Map(), media: new Map() };
    return {
      get: async (s, k) => m[s].get(k), all: async s => [...m[s].values()], keys: async s => [...m[s].keys()],
      put: async (s, k, v) => { m[s].set(k, s === 'boards' ? structuredClone(v) : v); }, del: async (s, k) => { m[s].delete(k); },
    };
  }
  let back = onDisk();

  // the very first version kept one board, in its own database
  async function firstVersion() {
    const d = await openDb('thought-board');
    try { return d.objectStoreNames.contains('kv') ? await ask(d, 'kv', 'readonly', o => o.get('board')) : null; }
    finally { d.close(); }
  }

  // Boards can come from anyone, so keep only fields we know, with sane values.
  const num = (v, d, lo = -1e6, hi = 1e6) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  const str = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';
  const one = (v, list) => list.includes(v) ? v : list[0];
  const key = v => typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : '';
  // only real web addresses: a javascript: link in a shared board must never run
  function webUrl(v) {
    try { const u = new URL(v); return /^https?:$/.test(u.protocol) && u.href.length < 2000 ? u.href : ''; } catch { return ''; }
  }
  function clean(raw) {
    if (!raw || !Array.isArray(raw.nodes)) throw new Error('not a board');
    const ids = new Set(), nodes = [], links = [], lids = new Set();
    for (const n of raw.nodes) {
      const id = key(n?.id);
      if (!id || ids.has(id)) continue;
      ids.add(id);
      nodes.push({
        id, type: one(n.type, TYPES), x: num(n.x, 0), y: num(n.y, 0),
        w: n.w ? num(n.w, 180, 110, 900) : 0, text: str(n.text, 20000),
        color: one(n.color, PAPERS), pin: one(n.pin, COLORS), rot: num(n.rot, 0, -15, 15),
        media: key(n.media || n.img), ratio: num(n.ratio, 0, 0, 20),
        url: webUrl(n.url), to: key(n.to), name: str(n.name, 200), size: num(n.size, 0, 0, 1e12),
      });
    }
    for (const l of Array.isArray(raw.links) ? raw.links : []) {
      const id = key(l?.id);
      if (!id || lids.has(id) || l.a === l.b || !ids.has(l.a) || !ids.has(l.b)) continue;
      lids.add(id);
      links.push({ id, a: l.a, b: l.b, color: one(l.color, COLORS), label: str(l.label, 60) });
    }
    const v = raw.view;
    return {
      id: key(raw.id) || uid(), made: num(raw.made, Date.now(), 0, 1e14), title: str(raw.title, 60) || 'Untitled board', nodes, links,
      view: v ? { x: num(v.x, 0, -1e7, 1e7), y: num(v.y, 0, -1e7, 1e7), z: num(v.z, 1, 0.15, 3) } : null,
    };
  }

  // First visit: a board that explains itself. Same shape as a version-1 save.
  function starter() {
    const bulb = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="510" viewBox="0 0 200 170"><rect width="200" height="170" fill="#26333b"/><circle cx="100" cy="72" r="66" fill="#f4c95d" opacity=".13"/><circle cx="100" cy="72" r="48" fill="#f4c95d" opacity=".2"/><path d="M100 36c-22 0-37 16-37 36 0 15 9 23 15 32 3 5 4 9 4 14h36c0-5 1-9 4-14 6-9 15-17 15-32 0-20-15-36-37-36z" fill="#f7d67c"/><path d="M88 116V86l-8-10m32 40V86l8-10M88 86q12 8 24 0" fill="none" stroke="#a8691c" stroke-width="3" stroke-linecap="round"/><path d="M84 124h32M86 133h28M92 142h16" stroke="#b9c2c6" stroke-width="6" stroke-linecap="round"/></svg>`);
    const n = (id, type, x, y, rot, color, pin, text, more) => ({ id, type, x, y, rot, color, pin, text, ...more });
    const l = (a, b, color, label = '') => ({ id: a + b, a, b, color, label });
    return {
      title: 'My thought board', images: { bulb },
      nodes: [
        n('hub', 'tape', 0, 0, -1.5, 'white', 'red', 'The big idea'),
        n('write', 'sticky', -390, -170, -4, 'yellow', 'blue', 'Double-click any paper to write on it.\n\nDouble-click the cork for a new note.'),
        n('tie', 'index', 370, -190, 2, 'white', 'red', 'Tying things together\nDrag from a pin to another paper and a string follows. Let go over bare cork and a new note goes up there.'),
        n('photo', 'photo', -350, 150, 3, 'white', 'green', 'Drop in pictures, videos or sound', { img: 'bulb', ratio: 200 / 170 }),
        n('branch', 'sticky', 20, 190, 2.5, 'pink', 'yellow', 'Pick a note and press Tab to branch off it.'),
        n('string', 'sticky', 390, 150, -3, 'blue', 'white', 'Click a string to recolour or label it. Drag its round grips to tie it somewhere else.'),
      ],
      links: [
        l('hub', 'write', 'red'), l('hub', 'tie', 'red', 'start here'), l('hub', 'photo', 'red'),
        l('hub', 'branch', 'red'), l('hub', 'string', 'red'), l('tie', 'string', 'blue'),
      ],
    };
  }

  return {
    PAPERS, COLORS, clean, webUrl, starter, firstVersion,
    useMemory: () => { back = inMemory(); }, useDisk: () => { back = onDisk(); },
    async boards() {
      const list = [];
      for (const b of await back.all('boards')) try { list.push(clean(b)); } catch { /* skip a damaged one, keep the rest */ }
      return list.sort((a, b) => a.made - b.made);
    },
    async board(id) { const b = await back.get('boards', id); return b && clean(b); },
    putBoard: b => back.put('boards', b.id, b),
    dropBoard: id => back.del('boards', id),
    current: () => back.get('kv', 'current'),
    setCurrent: id => back.put('kv', 'current', id),
    media: id => back.get('media', id),
    putMedia: (id, blob) => back.put('media', id, blob),
    // Drop media nothing points at. A day's grace covers undo in another open tab.
    async sweep() {
      const used = new Set((await back.all('boards')).flatMap(b => b.nodes.map(n => n.media)));
      for (const id of await back.keys('media'))
        if (!used.has(id) && Date.now() - parseInt(id.slice(0, 8), 36) > 864e5) await back.del('media', id);
    },
  };
})();
