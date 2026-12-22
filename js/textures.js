// Draws the cork and wood once at load, so there are no image files to ship.
// Everything wraps at the tile edge, which is what hides the repeat.
const Textures = (() => {
  // seeded, so the board looks the same every visit
  let seed = 7;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const make = (w, h) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return [c, c.getContext('2d')];
  };

  function cork(size) {
    const [c, g] = make(size, size);
    g.fillStyle = '#c4925c';
    g.fillRect(0, 0, size, size);

    // one irregular granule, redrawn across any edge it touches
    const grain = (r, color) => {
      const x = rnd() * size, y = rnd() * size, n = 5 + (rnd() * 4 | 0), pts = [];
      const stretch = 0.55 + rnd() * 0.45, turn = rnd() * Math.PI;
      for (let i = 0; i < n; i++) {
        const a = i / n * Math.PI * 2, k = r * (0.65 + rnd() * 0.5);
        const px = Math.cos(a) * k, py = Math.sin(a) * k * stretch;
        pts.push([px * Math.cos(turn) - py * Math.sin(turn), px * Math.sin(turn) + py * Math.cos(turn)]);
      }
      g.fillStyle = color;
      for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
        if (x + ox < -r * 2 || x + ox > size + r * 2 || y + oy < -r * 2 || y + oy > size + r * 2) continue;
        g.beginPath();
        pts.forEach(([px, py], i) => g[i ? 'lineTo' : 'moveTo'](x + ox + px, y + oy + py));
        g.fill();
      }
    };
    const scatter = (count, min, max, colors) => {
      for (let i = 0; i < count; i++) grain(min + rnd() * (max - min), colors[rnd() * colors.length | 0]);
    };
    scatter(1500, 6, 15, ['rgba(214,166,112,.42)', 'rgba(178,126,74,.36)', 'rgba(203,150,95,.45)', 'rgba(222,178,126,.34)']);
    scatter(3200, 2, 5, ['rgba(160,108,60,.38)', 'rgba(228,186,136,.42)', 'rgba(190,136,82,.5)']);
    scatter(900, 1, 3.2, ['rgba(104,64,32,.55)', 'rgba(126,80,42,.5)']);
    scatter(130, 2.5, 5.5, ['rgba(92,54,27,.5)', 'rgba(110,68,36,.55)']);
    return c;
  }

  function wood(w, h) {
    const [c, g] = make(w, h);
    g.fillStyle = '#5a3820';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 150; i++) {
      const y = rnd() * h, amp = rnd() * 3, turns = 1 + (rnd() * 2 | 0), phase = rnd() * 7;
      g.strokeStyle = rnd() > 0.45 ? `rgba(36,19,9,${0.08 + rnd() * 0.24})` : `rgba(150,99,58,${0.06 + rnd() * 0.18})`;
      g.lineWidth = 0.5 + rnd() * 1.8;
      g.beginPath();
      for (let x = 0; x <= w; x += 8) g.lineTo(x, y + Math.sin(x / w * Math.PI * 2 * turns + phase) * amp);
      g.stroke();
    }
    return c;
  }
  const quarterTurn = src => {
    const [c, g] = make(src.height, src.width);
    g.rotate(Math.PI / 2);
    g.drawImage(src, 0, -src.height);
    return c;
  };

  const put = (name, canvas) => canvas.toBlob(b =>
    document.documentElement.style.setProperty(name, `url(${URL.createObjectURL(b)})`));
  const plank = wood(720, 110), made = { cork: cork(640), wood: plank, tall: quarterTurn(plank) };
  put('--cork', made.cork);
  put('--wood', made.wood);
  put('--wood-tall', made.tall);
  return made;
})();
