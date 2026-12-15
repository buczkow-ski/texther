// Run from the project root. All shapes, keyframes and poster artwork are authored here.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const root = join('assets', 'library');
for (const dir of ['presets', 'overlays', 'previews']) mkdirSync(join(root, dir), { recursive: true });
const write = (file, data) => writeFileSync(join(root, file), data);
const json = (file, data) => write(file, JSON.stringify(data, null, 2) + '\n');
const items = [];
const slug = (name) => 'lib-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const prefix = { motion: 'AE.ADBE Motion', transform: 'AE.ADBE Geometry2', opacity: 'AE.ADBE Opacity' };
const channel = (channel, kind, keys, ease) => ({
  channel,
  keys: keys.map(([t, n, curve = ease]) => ({ t, v: { [kind]: n }, ease: curve })),
});
const scale = (keys, ease = 'easeOutCubic') => channel('motion.scale', 'mul', keys, ease);
const move = (keys, ease = 'sine-in-out') => channel('motion.position', 'rel', keys, ease);
const turn = (keys, ease = 'easeInOutQuint') => channel('motion.rotation', 'rel', keys, ease);
const fade = (keys) => channel('opacity.opacity', 'mul', keys, 'cubic-in-out');
const fx = (effect, param, keys, ease = 'easeOutCubic') =>
  channel('effect.AE.ADBE ' + effect + '.' + param, 'abs', keys, ease);
const blur = (keys) => fx('Gaussian Blur 2', 'blurriness', keys);
const light = (keys) => fx('Brightness & Contrast 2', 'brightness', keys);
const wave = (keys) => fx('Wave Warp', 'wave height', keys, 'linear');
const tint = (keys) => fx('Tint', 'amount to tint', keys);
const zero = [0, 0];
const hit = (n, t = 0.46) => [
  [0, 0, 'cubic-in'],
  [t, n],
  [1, 0],
];
const pulse = (n) => [
  [0, 1, 'cubic-in'],
  [0.48, n],
  [1, 1],
];
const appear = () =>
  fade([
    [0, 0],
    [0.45, 1],
    [1, 1],
  ]);
const colors = {
  transitions: ['#ffb42c', '#ff694d'],
  text: ['#bb9bff', '#8151f6'],
  basic: ['#66e5c1', '#1ca9be'],
  'video-effects': ['#ff719a', '#ec4461'],
  'liquid-glass': ['#8fffff', '#6294ff'],
  'camera-3d': ['#84caff', '#4671ed'],
};

function poster(category, style, index) {
  const [a, b] = colors[category];
  const rot = { 'whip-right': 180, 'whip-up': 90, spin: -35 }[style] ?? 0;
  const symbols = {
    whip: '<path d="M25 -43L-21 0 25 43M-23 -43L-69 0 -23 43M71 -43L25 0 71 43"/>',
    zoom: '<circle r="57"/><circle r="28"/><path d="M-78 -78l25 25m106 106 25 25M78 -78L53 -53M-53 53L-78 78"/>',
    spin: '<path d="M-68 0a68 68 0 1 1 68 68M-93 -21l25 29 26-29M-29 1a29 29 0 1 1 29 29"/>',
    shake: '<path d="M-84 0h25l12 -29 18 67L-5 -54 18 55 37 -23 53 5H84"/>',
    flash: '<path fill="url(#ink)" d="M14 -66L-48 12H-5L-19 66 47 -14H3Z"/>',
    glitch: '<path d="M-72 -41H42M-36 -21H76M-67 0H19M-52 21H66M-8 42H48"/>',
    blur: '<circle cx="-24" r="44"/><circle cx="24" r="44" opacity=".65"/>',
    float: '<path d="M-82 19Q-41 -60 0 0T82 -19"/><circle cy="-40" r="12"/>',
    pulse: '<path d="M0 56L-52 4C-96 -45 -33 -78 0 -38C33 -78 96 -45 52 4Z"/>',
    tilt: '<rect x="-70" y="-44" width="140" height="88" rx="14" transform="rotate(-16)"/>',
    sway: '<path d="M-80 -21v-30h35m90 0h35v30M-80 21v30h35m90 0h35v-30"/><circle r="29"/>',
    shimmer:
      '<rect x="-65" y="-48" width="116" height="96" rx="22"/><path d="M48 -68Q48 -29 87 -29Q48 -29 48 10Q48 -29 9 -29Q48 -29 48 -68Z" fill="white"/>',
  };
  const key = style.split('-')[0];
  const art =
    category === 'text'
      ? '<text text-anchor="middle" y="39" font-family="Arial,sans-serif" font-size="118" font-weight="800" letter-spacing="-7" stroke="none" fill="url(#ink)">Aa</text>'
      : symbols[key];
  if (!art) throw Error(style);
  const trail = [3, 2, 1]
    .map((n) => {
      const shift = style === 'zoom-out' ? 1 + n * 0.19 : 1 - n * 0.13;
      const transform =
        key === 'zoom'
          ? 'scale(' + shift + ')'
          : 'translate(' + -n * 14 + ' ' + ((index % 3) - 1) * n * 8 + ')';
      return '<use href="#mark" transform="' + transform + '" opacity="' + 0.23 / n + '"/>';
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">
  <defs>
    <linearGradient id="ink" x2=".8" y2="1"><stop stop-color="#fff"/><stop offset=".42" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>
    <radialGradient id="fog" cx="${35 + (index % 4) * 10}%" cy="48%" r="62%"><stop stop-color="${b}" stop-opacity=".42"/><stop offset="1" stop-color="${b}" stop-opacity="0"/></radialGradient>
    <pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="14" cy="14" r="1.25" fill="${a}" opacity=".28"/></pattern>
    <g id="mark" stroke="url(#ink)" stroke-width="12" stroke-linecap="round" stroke-linejoin="round" fill="none">${art}</g>
  </defs>
  <rect width="480" height="270" fill="#12151d"/><rect width="480" height="270" fill="url(#fog)"/><rect width="480" height="270" fill="url(#grid)"/>
  <g transform="translate(240 135) rotate(${rot})">
    <g stroke="${a}" opacity=".26" fill="none" transform="rotate(${index * 17})"><circle r="113" stroke-dasharray="2 7"/><circle r="103" stroke-width="3" stroke-dasharray="75 249"/></g>
    ${trail}<use href="#mark"/>
  </g></svg>\n`;
}

function preset(category, name, mode, durationSec, style, ...channels) {
  const id = slug(name);
  const requiredEffects = [
    ...new Set(
      channels.map(({ channel }) =>
        channel.startsWith('effect.')
          ? channel.slice(7, channel.lastIndexOf('.'))
          : prefix[channel.split('.')[0]],
      ),
    ),
  ];
  const file = 'presets/' + id + '.json';
  const preview = { poster: 'previews/' + id + '.svg', animationCss: style };
  json(file, {
    version: 1,
    id,
    name,
    mode,
    durationSec,
    requiredEffects,
    channels,
    previewClass: style,
    previewKeyframes: 'tx-lib-' + style,
  });
  write(preview.poster, poster(category, style, items.length));
  items.push({
    id,
    category,
    name,
    tags: [category, mode, style, ...requiredEffects.map((n) => n.slice(8))],
    kind: 'preset',
    file,
    preview,
    aspect: 'any',
    durationSec,
    meta: { presetKind: mode, direction: style },
  });
}

const transition = (name, sec, style, ...tracks) =>
  preset('transitions', name, 'transition', sec, style, ...tracks);
for (const [direction, x, y] of [
  ['Left', -0.24, 0],
  ['Right', 0.24, 0],
  ['Up', 0, -0.24],
]) {
  transition(
    'Whip Pan ' + direction,
    0.48,
    'whip-' + direction.toLowerCase(),
    channel(
      'transform.position',
      'rel',
      [
        [0, zero, 'cubic-in'],
        [0.46, [x, y], 'linear'],
        [0.54, [-x, -y]],
        [1, zero],
      ],
      'easeOutQuint',
    ),
    channel(
      'transform.scale',
      'mul',
      [
        [0, 1, 'cubic-in'],
        [0.46, 1.58],
        [0.54, 1.58],
        [1, 1],
      ],
      'easeOutCubic',
    ),
    blur(hit(64, 0.5)),
  );
}
transition('Zoom Punch In', 0.42, 'zoom-in', scale(pulse(1.63)), blur(hit(32)));
transition(
  'Zoom Punch Out',
  0.46,
  'zoom-out',
  scale([
    [0, 1.58],
    [0.58, 1],
    [0.8, 1.06],
    [1, 1],
  ]),
  blur([
    [0, 48],
    [0.64, 0],
    [1, 0],
  ]),
);
transition('Flash Cut', 0.32, 'flash', light(hit(100, 0.38)), tint(hit(78, 0.38)), blur(hit(16, 0.38)));
transition(
  'Glitch Pop',
  0.4,
  'glitch',
  wave([
    [0, 0],
    [0.28, 7],
    [0.4, 1],
    [0.58, 22],
    [0.72, 4],
    [1, 0],
  ]),
  move(
    [
      [0, zero],
      [0.31, [-0.04, 0]],
      [0.44, [0.06, 0]],
      [0.65, [-0.025, 0]],
      [1, zero],
    ],
    'linear',
  ),
  scale(pulse(1.18)),
  light(hit(30)),
);
transition(
  'Blur Dissolve',
  0.68,
  'blur',
  blur(hit(95, 0.5)),
  fade([
    [0, 1],
    [0.5, 0.04],
    [1, 1],
  ]),
);
transition(
  'Spin Whip',
  0.62,
  'spin',
  turn([
    [0, 0],
    [1, 360],
  ]),
  scale(pulse(2.12)),
  blur(hit(54)),
);

const text = (name, sec, style, ...tracks) => preset('text', name, 'in', sec, style, ...tracks);
text(
  'Pop Bounce In',
  0.54,
  'pop',
  scale([
    [0, 0.32, 'backOut'],
    [0.7, 1],
    [0.84, 0.97],
    [1, 1],
  ]),
  appear(),
);
text(
  'Slide Up Reveal',
  0.6,
  'slide',
  move(
    [
      [0, [0, 0.14]],
      [1, zero],
    ],
    'easeOutQuint',
  ),
  fx('Linear Wipe', 'transition completion', [
    [0, 100],
    [0.8, 0],
    [1, 0],
  ]),
  appear(),
);
text(
  'Blur Focus In',
  0.72,
  'blur',
  blur([
    [0, 63],
    [1, 0],
  ]),
  scale([
    [0, 1.12],
    [1, 1],
  ]),
  appear(),
);
text(
  'Elastic Drop In',
  0.86,
  'drop',
  move([
    [0, [0, -0.38], 'cubic-in'],
    [0.48, [0, 0.036]],
    [0.68, [0, -0.014]],
    [0.84, [0, 0.005]],
    [1, zero],
  ]),
  turn([
    [0, -7],
    [0.5, 1.8],
    [1, 0],
  ]),
  appear(),
);
preset(
  'text',
  'Smooth Fade Out',
  'out',
  0.65,
  'fade',
  fade([
    [0, 1],
    [1, 0],
  ]),
  move(
    [
      [0, zero],
      [1, [0, -0.035]],
    ],
    'cubic-in',
  ),
);

const effect = (name, sec, style, ...tracks) =>
  preset('video-effects', name, 'in-out', sec, style, ...tracks);
function shake(power) {
  return move(
    [
      [0, zero],
      ...[
        [-1, 0.7],
        [0.74, -0.86],
        [-0.65, -0.12],
        [0.48, 0.65],
        [-0.31, -0.42],
        [0.25, 0.04],
        [-0.09, 0.21],
      ].map(([x, y], i) => [(i + 1) / 8, [x * power, y * power]]),
      [1, zero],
    ],
    'linear',
  );
}
effect(
  'Camera Shake Subtle',
  0.77,
  'shake',
  shake(0.006),
  scale([
    [0, 1],
    [0.12, 1.025],
    [0.86, 1.025],
    [1, 1],
  ]),
);
effect(
  'Camera Shake Impact',
  0.56,
  'shake',
  shake(0.038),
  scale([
    [0, 1],
    [0.13, 1.18],
    [1, 1],
  ]),
  turn(
    [
      [0, 0],
      [0.12, -2],
      [0.25, 1.7],
      [0.48, -0.64],
      [1, 0],
    ],
    'linear',
  ),
  blur(hit(20, 0.12)),
);
effect('Chromatic Pulse', 0.82, 'pulse', tint(hit(96)), light(hit(24)), scale(pulse(1.045)));
effect(
  'Exposure Flash Hit',
  0.48,
  'flash',
  light(hit(90, 0.18)),
  blur(hit(18, 0.18)),
  scale([
    [0, 1],
    [0.22, 1.06],
    [1, 1],
  ]),
);
effect(
  'VHS Jitter',
  1.04,
  'glitch',
  wave([
    [0, 0],
    [0.1, 3],
    [0.17, 12],
    [0.26, 1],
    [0.68, 2],
    [0.81, 10],
    [1, 0],
  ]),
  shake(0.012),
  tint(hit(46)),
  scale(pulse(1.09)),
);

const loop = (name, sec, style, ...tracks) => preset('basic', name, 'loop', sec, style, ...tracks);
loop(
  'Float Loop',
  3.2,
  'float',
  move([
    [0, zero],
    [0.5, [0, -0.028]],
    [1, zero],
  ]),
);
loop(
  'Pulse Heartbeat Loop',
  1.18,
  'pulse',
  scale(
    [
      [0, 1],
      [0.12, 1.12],
      [0.25, 1],
      [0.36, 1.065],
      [0.57, 1],
      [1, 1],
    ],
    'sine-in-out',
  ),
);
loop(
  'Breathe Scale Loop',
  3.8,
  'zoom-in',
  scale(
    [
      [0, 1],
      [0.5, 1.055],
      [1, 1],
    ],
    'sine-in-out',
  ),
);
loop(
  'Gentle Tilt Drift',
  4.6,
  'tilt',
  turn(
    [
      [0, 0],
      [0.25, 1.8],
      [0.75, -1.8],
      [1, 0],
    ],
    'sine-in-out',
  ),
  move([
    [0, zero],
    [0.5, [0.012, -0.009]],
    [1, zero],
  ]),
);
preset(
  'camera-3d',
  'Slow Push-In Drift',
  'in',
  5.5,
  'zoom-in',
  scale(
    [
      [0, 1],
      [1, 1.16],
    ],
    'sine-in-out',
  ),
  move([
    [0, zero],
    [1, [-0.038, 0.016]],
  ]),
);
preset(
  'camera-3d',
  'Handheld Sway',
  'loop',
  3.6,
  'sway',
  move([
    [0, zero],
    [0.23, [0.009, -0.005]],
    [0.5, [-0.004, -0.012]],
    [0.76, [-0.01, 0.006]],
    [1, zero],
  ]),
  turn(
    [
      [0, 0],
      [0.4, 0.48],
      [0.77, -0.32],
      [1, 0],
    ],
    'sine-in-out',
  ),
  scale([
    [0, 1.05],
    [1, 1.05],
  ]),
);
preset(
  'liquid-glass',
  'Frosted Blur Reveal',
  'in',
  0.92,
  'blur',
  blur([
    [0, 86],
    [1, 0],
  ]),
  light([
    [0, 28],
    [1, 0],
  ]),
  appear(),
);
preset(
  'liquid-glass',
  'Glass Shimmer Fade',
  'in',
  1.15,
  'shimmer',
  light(hit(53, 0.33)),
  blur([
    [0, 18],
    [0.77, 0],
    [1, 0],
  ]),
  fx('Crop', 'right', [
    [0, 100],
    [0.65, 0],
    [1, 0],
  ]),
  appear(),
);

// PNG encoder. One unfiltered scanline per row, straight RGB with 8-bit alpha.
const crcTable = Array.from({ length: 256 }, (_, c) => {
  for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  return c;
});
function chunk(type, data) {
  const block = Buffer.alloc(12 + data.length);
  block.writeUInt32BE(data.length);
  block.write(type, 4);
  data.copy(block, 8);
  let crc = -1;
  for (const byte of block.subarray(4, -4)) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  block.writeUInt32BE((crc ^ -1) >>> 0, 8 + data.length);
  return block;
}
function encode(width, height, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++)
    pixels.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const amber = [255, 183, 36],
  white = [255, 252, 242],
  ink = [14, 19, 30, 242],
  cyan = [50, 242, 255],
  red = [255, 57, 77];
function surface(width, height) {
  const pixels = Buffer.alloc(width * height * 4);
  // Analytic signed distances give a one-pixel coverage ramp. Composite in drawing order.
  function paint(x0, y0, x1, y1, distance, color, glow = 0) {
    for (let j = Math.max(0, Math.floor(y0 - glow - 2)); j < Math.min(height, y1 + glow + 2); j++) {
      for (let i = Math.max(0, Math.floor(x0 - glow - 2)); i < Math.min(width, x1 + glow + 2); i++) {
        const d = distance(i + 0.5, j + 0.5);
        const coverage = glow ? Math.max(0, 1 - Math.max(0, d) / glow) ** 3 : Math.min(1, 0.5 - d);
        if (coverage <= 0) continue;
        const c = typeof color === 'function' ? color(i, j) : color;
        const src = (coverage * (c[3] ?? 255)) / 255;
        const k = (j * width + i) * 4;
        const dst = ((1 - src) * pixels[k + 3]) / 255;
        for (let l = 0; l < 3; l++)
          pixels[k + l] = Math.round((src * c[l] + dst * pixels[k + l]) / (src + dst));
        pixels[k + 3] = Math.round((src + dst) * 255);
      }
    }
  }
  function box(x, y, w, h, r, c, stroke = 0, glow = 0) {
    paint(
      x - stroke,
      y - stroke,
      x + w + stroke,
      y + h + stroke,
      (u, v) => {
        const a = Math.abs(u - x - w / 2) - w / 2 + r,
          b = Math.abs(v - y - h / 2) - h / 2 + r;
        const d = Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - r;
        return stroke ? Math.abs(d) - stroke / 2 : d;
      },
      c,
      glow,
    );
  }
  function circle(x, y, r, c, stroke = 0, glow = 0) {
    box(x - r, y - r, 2 * r, 2 * r, r, c, stroke, glow);
  }
  function line(x, y, u, v, size, c) {
    const dx = u - x,
      dy = v - y,
      r = size / 2;
    paint(
      Math.min(x, u) - r,
      Math.min(y, v) - r,
      Math.max(x, u) + r,
      Math.max(y, v) + r,
      (a, b) => {
        const t = Math.max(0, Math.min(1, ((a - x) * dx + (b - y) * dy) / (dx * dx + dy * dy)));
        return Math.hypot(a - x - t * dx, b - y - t * dy) - r;
      },
      c,
    );
  }
  function triangle(x, y, u, v, p, q, c) {
    const edge = (a, b, h, k) => (s, t) => ((s - a) * (k - b) - (t - b) * (h - a)) / Math.hypot(k - b, h - a);
    const one = edge(x, y, u, v),
      two = edge(u, v, p, q),
      three = edge(p, q, x, y);
    const sign = one(p, q) > 0 ? -1 : 1;
    paint(
      Math.min(x, u, p),
      Math.min(y, v, q),
      Math.max(x, u, p),
      Math.max(y, v, q),
      (a, b) => Math.max(sign * one(a, b), sign * two(a, b), sign * three(a, b)),
      c,
    );
  }
  return { pixels, box, circle, line, triangle };
}

function overlay(category, name, draw, width = 1080) {
  const id = slug(name),
    height = 1080;
  const canvas = surface(width, height);
  draw(canvas);
  const file = 'overlays/' + id + '.png';
  const png = encode(width, height, canvas.pixels);
  write(file, png);
  const poster = 'previews/' + id + '.svg';
  write(
    poster,
    `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270"><defs><pattern id="checker" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="24" height="24" fill="#262931"/><path d="M0 0h12v12H0zM12 12h12v12H12z" fill="#1e2128"/></pattern></defs><rect width="480" height="270" fill="url(#checker)"/><image width="480" height="270" href="data:image/png;base64,${png.toString('base64')}"/></svg>\n`,
  );
  items.push({
    id,
    category,
    name,
    tags: [category, 'overlay', 'png', 'transparent'],
    kind: 'media',
    file,
    preview: { poster },
    aspect: width === 1080 ? '1:1' : '16:9',
    durationSec: 5,
    meta: { width, height },
  });
}

const highlight = (name, draw) => overlay('highlight', name, draw);
highlight('Amber Focus Box', ({ box, circle }) => {
  box(108, 235, 864, 610, 45, [255, 175, 29, 25]);
  box(108, 235, 864, 610, 45, amber, 21);
  for (const x of [108, 972]) for (const y of [281, 799]) circle(x, y, 15, white);
});
highlight('Neon Cyan Frame', ({ box }) => {
  box(100, 185, 880, 710, 64, [10, 204, 255, 190], 20, 80);
  box(100, 185, 880, 710, 64, cyan, 17);
  box(100, 185, 880, 710, 64, white, 5);
});
highlight('Red Alert Box', ({ box, circle, line }) => {
  box(110, 260, 860, 560, 26, red, 23);
  circle(940, 270, 77, ink);
  circle(940, 270, 68, red);
  line(940, 233, 940, 276, 17, white);
  circle(940, 304, 10, white);
});
highlight('Corner Brackets', ({ line }) => {
  for (const x of [125, 955])
    for (const y of [200, 880]) {
      const dx = x < 540 ? 1 : -1,
        dy = y < 540 ? 1 : -1;
      line(x, y, x + dx * 152, y, 27, white);
      line(x, y, x, y + dy * 152, 27, white);
      line(x + dx * 35, y + dy * 35, x + dx * 78, y + dy * 35, 9, amber);
    }
});
highlight('Curved Arrow Amber', ({ line }) => {
  const point = (t) => [128 + 240 * t + 540 * t * t, 848 - 1220 * t + 820 * t * t];
  for (let i = 1; i <= 96; i++) line(...point((i - 1) / 96), ...point(i / 96), 32 + i * 0.32, amber);
  line(908, 448, 744, 217, 64, amber);
  line(908, 448, 652, 520, 64, amber);
});
highlight('Straight Pointer Arrow', ({ line, triangle }) => {
  line(162, 891, 748, 306, 81, white);
  triangle(935, 108, 811, 478, 565, 232, white);
  line(162, 891, 554, 500, 24, amber);
});
highlight('Circle Highlight', ({ circle, line }) => {
  circle(518, 566, 379, amber, 29);
  circle(518, 566, 353, [255, 208, 87, 180], 5);
  for (const angle of [-0.99, -0.75, -0.51]) {
    const point = (r) => [518 + r * Math.cos(angle), 566 + r * Math.sin(angle)];
    line(...point(430), ...point(514), 19, amber);
  }
});

const lower = (name, draw) => overlay('message', 'Lower Third ' + name, draw, 1920);
lower('Modern Amber', ({ box }) => {
  box(117, 784, 937, 173, 25, ink);
  box(117, 784, 24, 173, 12, amber);
  box(166, 942, 537, 15, 7, amber);
  box(166, 755, 228, 45, 12, amber);
});
lower('Dark Glass', ({ box, line }) => {
  box(115, 750, 1110, 222, 41, (_x, y) => [25, 35, 52, 148 + (y - 750) * 0.34]);
  box(115, 750, 1110, 222, 41, [215, 239, 255, 145], 3);
  line(167, 805, 167, 913, 7, cyan);
  line(202, 778, 520, 778, 2, [255, 255, 255, 130]);
});
lower('Podcast Plate', ({ box, line, circle }) => {
  box(120, 762, 1090, 200, 100, ink);
  circle(220, 862, 81, amber);
  for (const [i, h] of [10, 23, 41, 28, 12].entries())
    line(180 + i * 20, 862 - h, 180 + i * 20, 862 + h, 10, ink);
  circle(1126, 862, 13, red);
  circle(1126, 862, 24, red, 3);
});
overlay('social-media', 'Subscribe Pill Badge', ({ box, triangle, line }) => {
  box(82, 381, 916, 318, 159, red);
  box(151, 445, 280, 190, 53, white);
  triangle(265, 485, 265, 595, 355, 540, red);
  line(775, 470, 775, 610, 30, white);
  line(705, 540, 845, 540, 30, white);
  line(555, 451, 555, 629, 4, [255, 255, 255, 126]);
});
overlay('social-media', 'Bell Notify Pill', ({ box, circle, line, triangle }) => {
  box(110, 340, 860, 400, 200, ink);
  circle(333, 544, 143, amber);
  circle(333, 599, 28, ink);
  box(269, 460, 128, 126, 60, ink);
  triangle(333, 447, 243, 586, 423, 586, ink);
  line(248, 587, 418, 587, 15, ink);
  circle(333, 463, 14, ink);
  circle(862, 355, 63, red);
  circle(862, 355, 23, white);
});
overlay('message', 'Callout Speech Bubble', ({ box, triangle }) => {
  triangle(248, 701, 218, 883, 448, 701, white);
  box(94, 235, 892, 520, 99, white);
  box(176, 302, 161, 19, 9, amber);
});
overlay('timer', 'Timer Frame Pill', ({ box, circle, line }) => {
  box(70, 381, 940, 318, 159, ink);
  box(70, 381, 940, 318, 159, amber, 12);
  circle(254, 540, 81, amber, 14);
  line(254, 540, 254, 485, 14, white);
  line(254, 540, 292, 562, 14, white);
  line(237, 430, 271, 430, 14, amber);
});
overlay('counter', 'Counter Badge Plate', ({ box, line }) => {
  box(105, 302, 870, 476, 87, ink);
  box(105, 302, 257, 476, 87, amber);
  for (const x of [220, 284]) line(x, 454, x - 38, 626, 20, ink);
  for (const y of [504, 576]) line(163, y, 305, y, 19, ink);
});
overlay('logo-3d', 'Glow Logo Frame', ({ circle }) => {
  circle(540, 551, 399, [95, 64, 255, 184], 34, 116);
  circle(540, 558, 390, [83, 54, 190], 28);
  circle(540, 540, 390, (x, y) => [90 + (150 * x) / 1080, 225 - (140 * y) / 1080, 255], 27);
  circle(540, 540, 402, white, 5);
  circle(540, 540, 356, cyan, 4);
});

json('catalog.pack2.json', { items });
console.log(
  'Generated ' +
    items.filter((i) => i.kind === 'preset').length +
    ' presets, ' +
    items.filter((i) => i.kind === 'media').length +
    ' RGBA overlays and ' +
    items.length +
    ' posters.',
);
