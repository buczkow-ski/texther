/* global document, window, requestAnimationFrame, cancelAnimationFrame, performance, URL, AbortController, setTimeout, clearTimeout, fetch */
'use strict';

const $ = selector => document.querySelector(selector);
const $$ = selector => Array.from(document.querySelectorAll(selector));
const ns = 'http://www.w3.org/2000/svg';
const caption = $('.caption');
const tracks = $('.tracks');
const slider = $('#scrub');
const playback = $('#playback');
let language = 'pl';

function svgNode(parent, tag, attributes) {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  parent.append(node);
  return node;
}

// A deterministic landscape keeps the monitor and every timeline thumbnail in sync.
function drawScene() {
  let seed = 41;
  function random() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  function ridge(points, fill, detail) {
    let path = 'M0 300';
    for (let x = 0; x < 800; x += 2) {
      const t = x / 800 * (points.length - 1);
      const i = Math.floor(t);
      const y = points[i] + (points[i + 1] - points[i]) * (t - i);
      const noise = Math.sin(x / 8) * 2 + Math.sin(x / 19) * 3 + random() * detail;
      path += 'L' + x + ' ' + Math.round(y + noise);
    }
    svgNode($('#ridges'), 'path', { d: path + 'H800V300Z', fill });
  }
  ridge([66,90,75,101,89,133,103,129,111,135,150,129,142,89,115,94,77], 'url(#mist)', 4);
  ridge([64,90,105,143,128,156,130,161,142,177,154,166,123,136,119,70,95], 'url(#hill)', 5);
  ridge([94,80,113,126,150,153,176,168,195,182,193,166,169,152,156,121,88], '#6b3640', 5);
  ridge([91,116,146,153,183,187,209,198,219,207,193,198,170,157,150,118,99], '#432535', 7);
  ridge([130,161,166,196,209,228,220,231,247,219,226,207,204,182,172,137,123], '#322031', 10);

  let trees = '';
  for (let i = 0; i < 180; i++) {
    const right = i % 2;
    const edge = Math.floor(random() * (right ? 236 : 155));
    const x = right ? 800 - edge : edge;
    const y = Math.round((right ? 222 : 181) + edge * .36 + random() * 14);
    const height = Math.round(9 + random() ** 3 * (right ? 139 : 108) * (1 - edge / 248));
    for (let n = 1; n <= 6; n++) {
      const w = Math.ceil(height * (.032 + n * .016));
      const top = y - height + Math.round(height * (n - 1) * .125);
      const base = top + Math.round(height * .34);
      trees += 'M' + x + ' ' + top + 'L' + (x - w) + ' ' + base + 'h' + (2 * w) + 'Z';
    }
  }
  svgNode($('#forest'), 'path', { d: trees, fill: '#11121e' });
  for (let i = 0; i < 16; i++) {
    const thumb = svgNode($('.video'), 'svg', { viewBox: '0 0 800 300', preserveAspectRatio: 'xMidYMid slice' });
    svgNode(thumb, 'use', { href: '#scene', width: 800, height: 300 });
  }
  let waveform = '';
  for (let i = 0; i < 900; i += 2) {
    const amplitude = Math.round(1 + 12 * random() * Math.abs(Math.sin(i / 37) * Math.cos(i / 15)));
    waveform += 'M' + i + ' ' + (14 - amplitude) + 'v' + (amplitude * 2);
  }
  $('#soundwave').setAttribute('d', waveform);
}
drawScene();

const phrases = {
  pl: ['W górach', 'Złap ten moment', 'Słońce już znika', 'Idziemy dalej'],
  en: ['Up here', 'Catch this moment', 'The sun sets', 'We keep going'],
};
const cuts = [0, 40, 105, 175, 225];
const fps = 25;
const lastFrame = cuts.at(-1);
let frame = Number(slider.value);
let clip = -1;
let animation = null;

function render(next) {
  frame = next;
  const index = cuts.slice(1).findIndex(end => frame < end);
  const current = index < 0 ? cuts.length - 2 : index;
  if (clip !== current) {
    clip = current;
    const words = phrases[language][clip].split(' ');
    caption.replaceChildren();
    words.forEach((word, i) => {
      const span = document.createElement('span');
      span.textContent = word;
      if (i) caption.append(' ');
      caption.append(span);
    });
    $$('.segments span').forEach((el, i) => el.classList.toggle('current', i === clip));
  }
  const elapsed = (frame - cuts[clip]) / (cuts[clip + 1] - cuts[clip]);
  const count = caption.children.length;
  const active = Math.min(count - 1, Math.floor(elapsed * count));
  Array.from(caption.children).forEach((el, i) => el.classList.toggle('active', i === active));
  slider.value = frame;
  tracks.style.setProperty('--position', (frame / lastFrame * 100) + '%');
  const pad = number => String(number).padStart(2, '0');
  const time = '00:00:' + pad(Math.floor(frame / fps)) + ':' + pad(frame % fps);
  $('.clock').textContent = time;
  slider.setAttribute('aria-valuetext', time);
}

function playbackLabel() {
  const playing = animation !== null;
  playback.setAttribute('aria-label', playing ? (language === 'pl' ? 'Pauza' : 'Pause') : (language === 'pl' ? 'Odtwórz' : 'Play'));
  $('#playback use').setAttribute('href', playing ? '#pause' : '#play');
}

function pause() {
  cancelAnimationFrame(animation);
  animation = null;
  playbackLabel();
}

playback.addEventListener('click', () => {
  if (animation !== null) return pause();
  const start = performance.now();
  const initial = frame === lastFrame ? 0 : frame;
  function tick(now) {
    const next = Math.min(lastFrame, initial + Math.floor(Math.max(0, now - start) * fps / 1000));
    if (frame !== next) render(next);
    if (frame === lastFrame) return pause();
    animation = requestAnimationFrame(tick);
  }
  animation = requestAnimationFrame(tick);
  playbackLabel();
});
slider.addEventListener('input', () => {
  pause();
  render(Number(slider.value));
});
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

function select(button) {
  for (const item of button.parentElement.children) item.setAttribute('aria-pressed', String(item === button));
}
for (const button of $$('.colors button')) {
  button.addEventListener('click', () => {
    select(button);
    caption.style.setProperty('--highlight', button.style.getPropertyValue('--swatch'));
  });
}
for (const button of $$('.presets button')) {
  button.title = button.lastChild.textContent;
  button.setAttribute('aria-label', button.title);
  button.addEventListener('click', () => {
    select(button);
    caption.dataset.style = button.dataset.style;
  });
}

const translations = $$('[data-en]').map(el => [el, el.textContent]);
const labels = $$('[data-label]').map(el => [el, el.getAttribute('aria-label')]);
const description = $('meta[name=description]');
const polishTitle = document.title;
const polishDescription = description.content;
function changeLanguage(lang) {
  language = lang;
  const english = lang === 'en';
  document.documentElement.lang = lang;
  document.title = english ? 'Texther — Captions and editing in Adobe Premiere Pro' : polishTitle;
  description.content = english ? 'Free Adobe Premiere Pro 25+ plug-in for offline captions, editing and effects. Open source under MIT, with zero telemetry.' : polishDescription;
  for (const [el, original] of translations) el.textContent = english ? el.dataset.en : original;
  for (const [el, original] of labels) el.setAttribute('aria-label', english ? el.dataset.label : original);
  $('.segments').replaceChildren(...phrases[lang].map((phrase, index) => {
    const segment = document.createElement('span');
    segment.textContent = phrase;
    segment.style.flex = String(cuts[index + 1] - cuts[index]);
    return segment;
  }));
  clip = -1;
  render(frame);
  playbackLabel();
}
for (const button of $$('.languages button')) {
  button.addEventListener('click', () => {
    select(button);
    changeLanguage(button.lang);
  });
}
changeLanguage(language);

// Use the project's release address from the markup. No requests until a download is requested.
const dialog = $('dialog');
const releases = $('dialog a');
const repository = new URL(releases.href).pathname.split('/').slice(1, 3).join('/');
let pending;
dialog.addEventListener('close', () => pending?.abort());
for (const link of $$('[data-platform]')) {
  link.addEventListener('click', async event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const windows = link.dataset.platform === 'Windows';
    const pl = language === 'pl';
    const status = $('dialog p');
    $('#download-title').textContent = 'Texther · ' + link.dataset.platform;
    status.textContent = pl ? 'Sprawdzam dostępne wydania…' : 'Checking available releases…';
    releases.hidden = true;
    dialog.showModal();
    const request = new AbortController();
    pending = request;
    const timeout = setTimeout(() => request.abort(), 8000);
    try {
      const result = await fetch('https://api.github.com/repos/' + repository + '/releases', {
        signal: request.signal, credentials: 'omit', referrerPolicy: 'no-referrer'
      });
      if (!result.ok) throw new Error(String(result.status));
      const versions = (await result.json()).filter(release => !release.draft);
      const latest = versions.find(release => !release.prerelease) ?? versions[0];
      const files = latest?.assets ?? [];
      const find = pattern => files.find(file => pattern.test(file.name))?.browser_download_url;
      const url = windows ? find(/^Texther-Setup(?:-.*)?\.exe$/i)
        : find(/^Texther-.*\.dmg$/i) ?? find(/^Texther-.*\.pkg$/i);
      if (!url?.startsWith('https://github.com/' + repository + '/releases/download/')) throw new Error('404');
      if (pending !== request || !dialog.open) return;
      dialog.close();
      window.location.assign(url);
    } catch (error) {
      if (pending !== request || !dialog.open) return;
      const unavailable = error.message === '404';
      releases.hidden = false;
      status.textContent = unavailable
        ? (pl ? 'Instalator dla tego systemu nie jest jeszcze dostępny w najnowszym wydaniu. Zobacz wszystkie pliki na GitHubie.' : 'An installer for this platform is not yet available in the latest release. View all files on GitHub.')
        : (pl ? 'Nie udało się sprawdzić wydania. Sprawdź połączenie lub wybierz instalator na GitHubie.' : 'Could not check the release. Check your connection or choose an installer on GitHub.');
    } finally {
      clearTimeout(timeout);
    }
  });
}
