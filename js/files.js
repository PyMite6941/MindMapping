// Everything that leaves or enters the app: .corkboard files, share links,
// stand-alone web pages and pictures.
//
// A .corkboard file is:
//   8 bytes   "CORKBD2\n"
//   4 bytes   length of the header, little-endian
//   header    JSON { boards: [...], media: [{ id, type, size }] }
//   the rest  each media file's raw bytes, in that order
const Files = (() => {
  const MAGIC = 'CORKBD2\n', EXT = '.corkboard';

  // boards + Map(id -> Blob) -> one file
  function encode(boards, media) {
    const list = [...media];
    const head = new TextEncoder().encode(JSON.stringify({ boards, media: list.map(([id, b]) => ({ id, type: b.type, size: b.size })) }));
    const len = new DataView(new ArrayBuffer(4));
    len.setUint32(0, head.length, true);
    return new Blob([MAGIC, len.buffer, head, ...list.map(([, b]) => b)], { type: 'application/x-corkboard' });
  }

  async function decode(file) {
    if (await file.slice(0, 8).text() !== MAGIC) return firstVersion(JSON.parse(await file.text()));
    const len = new DataView(await file.slice(8, 12).arrayBuffer()).getUint32(0, true);
    const head = JSON.parse(await file.slice(12, 12 + len).text());
    const media = new Map();
    let at = 12 + len;
    for (const m of head.media || []) {
      if (!(m.size >= 0) || at + m.size > file.size) throw new Error('file is cut short');
      media.set(String(m.id), file.slice(at, at += m.size, String(m.type)));
    }
    return { boards: head.boards.map(Store.clean), media };
  }

  // version 1 was plain JSON with pictures as data: addresses
  async function firstVersion(doc) {
    const media = new Map();
    for (const [id, src] of Object.entries(doc.images || {}))
      if (typeof src === 'string' && src.startsWith('data:image/')) media.set(id, await (await fetch(src)).blob());
    return { boards: [Store.clean(doc)], media };
  }

  // ---------- links: the whole board squeezed in after the # ----------
  const pipe = (blob, stream) => blob.stream().pipeThrough(stream);
  const dataUrl = blob => new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = () => no(r.error);
    r.readAsDataURL(blob);
  });
  const base64 = async blob => { const s = await dataUrl(blob); return s.slice(s.indexOf(',') + 1); };

  async function toHash(boards) {
    // empty fields are most of the bulk, and clean() puts them back
    const slim = boards.map(b => ({ ...b, nodes: b.nodes.map(n => Object.fromEntries(Object.entries(n).filter(([, v]) => v !== '' && v !== 0).map(([k, v]) => [k, k === 'x' || k === 'y' ? Math.round(v) : v]))) }));
    const packed = await new Response(pipe(new Blob([JSON.stringify(slim)]), new CompressionStream('deflate-raw'))).blob();
    return '#b=' + (await base64(packed)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  async function fromHash(hash) {
    const bytes = Uint8Array.from(atob(hash.slice(3).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const reader = pipe(new Blob([bytes]), new DecompressionStream('deflate-raw')).getReader(), parts = [];
    for (let total = 0, r; !(r = await reader.read()).done;) {
      if ((total += r.value.length) > 2e7) throw new Error('too big');   // a tiny link can unpack to gigabytes
      parts.push(r.value);
    }
    return { boards: JSON.parse(await new Blob(parts).text()).map(Store.clean), media: new Map() };
  }

  // ---------- stand-alone page ----------
  // js/page.js holds the app squashed into one string (see tools/bundle.mjs).
  // A page opened from disk can't read its own files, so it has to be prepared ahead.
  const template = () => window.PAGE ? Promise.resolve(window.PAGE) : new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = 'js/page.js';
    s.onload = () => ok(window.PAGE);
    s.onerror = () => no(new Error('js/page.js is missing'));
    document.head.append(s);
  });
  async function toPage(boards, media) {
    const { html } = await template();
    const cut = html.indexOf('<!--BOARD-->');
    return new Blob([html.slice(0, cut), '<script type="text/plain" id="embedded">', await base64(encode(boards, media)), '</' + 'script>', html.slice(cut)], { type: 'text/html' });
  }
  const fromPage = async el => decode(await (await fetch('data:application/octet-stream;base64,' + el.textContent)).blob());

  // ---------- picture ----------
  // The browser draws the real board for us: the DOM goes inside an SVG, the SVG onto a canvas.
  async function toPicture(world, area, title) {
    const { html } = await template(), css = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'));
    const pad = 70, edge = 26, w = area.r - area.l + pad * 2, h = area.b - area.t + pad * 2;
    const k = Math.min(2, 7000 / Math.max(w, h));
    const copy = world.cloneNode(true);
    copy.style.transform = `translate(${pad - area.l}px, ${pad - area.t}px)`;
    const live = [...world.querySelectorAll('img, video')], twins = [...copy.querySelectorAll('img, video')];
    for (let i = 0; i < live.length; i++) {
      const c = document.createElement('canvas'), el = live[i];
      let src = '';
      try {
        c.width = el.naturalWidth || el.videoWidth; c.height = el.naturalHeight || el.videoHeight;
        c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
        src = c.toDataURL('image/png');
      } catch { /* pictures from other sites can't be copied; leave the space dark */ }
      const img = document.createElement('img');
      if (src) { img.src = src; twins[i].replaceWith(img); } else twins[i].remove();
    }
    copy.querySelectorAll('[data-hint]').forEach(e => e.removeAttribute('data-hint'));   // no "Caption" prompts
    copy.querySelectorAll('iframe, audio').forEach(e => e.remove());
    copy.querySelectorAll('.selected, .quiet, .only').forEach(e => e.classList.remove('selected', 'quiet', 'only'));
    const wrap = document.createElement('div'), style = document.createElement('style');
    style.textContent = css;
    wrap.style.cssText = `position:relative;width:${w}px;height:${h}px;font:17px/1.3 Hand;color:#2b2622`;
    wrap.append(style, copy);
    const xml = new XMLSerializer().serializeToString(wrap);
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w * k}" height="${h * k}" viewBox="0 0 ${w} ${h}"><foreignObject width="${w}" height="${h}">${xml}</foreignObject></svg>`);
    await img.decode();

    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = (w + edge * 2) * k; c.height = (h + edge * 2) * k;
    g.scale(k, k);
    g.fillStyle = g.createPattern(Textures.cork, 'repeat'); g.fillRect(0, 0, w + edge * 2, h + edge * 2);
    g.drawImage(img, edge, edge, w, h);
    g.shadowColor = 'rgb(40 18 4 / .6)'; g.shadowBlur = 14 * k; g.shadowOffsetX = 2 * k; g.shadowOffsetY = 4 * k;
    const W = w + edge * 2, H = h + edge * 2;
    g.fillStyle = g.createPattern(Textures.tall, 'repeat'); g.fillRect(0, 0, edge, H); g.fillRect(W - edge, 0, edge, H);
    g.fillStyle = g.createPattern(Textures.wood, 'repeat'); g.fillRect(0, 0, W, edge); g.fillRect(0, H - edge, W, edge);
    g.font = '17px Typed';
    const tw = Math.min(W - 80, g.measureText(title).width + 50);
    g.fillStyle = '#d9b75f'; g.fillRect((W - tw) / 2, 5, tw, 32);
    g.shadowColor = 'transparent'; g.fillStyle = '#3a2705'; g.textAlign = 'center';
    g.fillText(title, W / 2, 27, tw - 20);
    return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('too big to draw')), 'image/png'));
  }

  const fileName = (title, ext) => (title.trim().replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-') || 'thought-board') + ext;
  function download(blob, name) {
    const a = document.createElement('a'), url = URL.createObjectURL(blob);
    a.href = url; a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return { EXT, encode, decode, firstVersion, toHash, fromHash, toPage, fromPage, toPicture, fileName, download };
})();
