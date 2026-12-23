#!/usr/bin/env node
// Usage: node check.cjs <file-or-url> [--out dir]
// Exit codes: 0 no errors, 1 page has errors, 2 the check could not run.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

function stop(msg) { console.error(msg); process.exit(2); }

const args = process.argv.slice(2);
let out = 'site-check';
let target;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out') out = args[++i] || stop('--out needs a folder');
  else target = args[i];
}
if (!target) stop('Usage: node check.cjs <file-or-url> [--out dir]');

let url = target;
if (!/^https?:\/\//.test(target)) {
  if (!fs.existsSync(target)) stop(`No such file: ${target}`);
  url = pathToFileURL(path.resolve(target)).href;
}

function loadPlaywright() {
  for (const from of [process.cwd(), __dirname]) {
    try { return require(require.resolve('playwright', { paths: [from] })); } catch {}
  }
  stop('Playwright is missing. Install it with:\n  npm i -D playwright && npx playwright install chromium');
}

const VIEWS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'reduced-motion', width: 1440, height: 900, reducedMotion: 'reduce' },
  { name: 'no-js', width: 390, height: 844, javaScriptEnabled: false },
];

// Runs inside the page.
function inspect() {
  const found = [];
  const add = (level, rule, detail) => found.push({ level, rule, detail });
  const label = (el) => {
    const t = (el.innerText || el.getAttribute('src') || '').trim().replace(/\s+/g, ' ').slice(0, 50);
    return `<${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}> ${t}`;
  };
  const shown = (el) => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 1;
  const opacity = (el) => {
    let o = 1;
    for (let n = el; n; n = n.parentElement) o *= +getComputedStyle(n).opacity;
    return o;
  };

  const vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw + 1) {
    const wide = [...document.body.querySelectorAll('*')]
      .filter((e) => shown(e) && e.getBoundingClientRect().right > vw + 1).slice(0, 3).map(label);
    add('ERROR', 'page scrolls sideways', wide.join(' | '));
  }

  for (const img of document.images) {
    if (img.complete && !img.naturalWidth) add('ERROR', 'broken image', label(img));
    if (!img.hasAttribute('alt')) add('ERROR', 'image without alt', label(img));
  }

  const h1 = document.querySelectorAll('h1').length;
  if (h1 !== 1) add('WARN', 'expected one h1', `found ${h1}`);
  if (!document.title.trim()) add('ERROR', 'missing page title', '');
  if (!document.documentElement.lang) add('WARN', 'missing lang on <html>', '');
  if (!document.querySelector('meta[name=viewport]')) add('ERROR', 'missing viewport meta', '');

  const ids = new Set();
  for (const el of document.querySelectorAll('[id]')) {
    if (ids.has(el.id)) add('ERROR', 'duplicate id', el.id);
    ids.add(el.id);
  }
  for (const a of document.querySelectorAll('a[href^="#"]')) {
    const id = decodeURIComponent(a.getAttribute('href').slice(1));
    if (!id) add('WARN', 'link goes nowhere (#)', label(a));
    else if (id !== 'top' && !document.getElementById(id)) add('ERROR', 'link to missing section', `#${id}`);
  }

  for (const el of document.querySelectorAll('a[href], button, [role=button]')) {
    if (!shown(el)) continue;
    const named = el.innerText.trim() || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') ||
      el.title || [...el.querySelectorAll('img[alt], svg title')].some((n) => (n.alt || n.textContent || '').trim());
    if (!named) add('ERROR', 'control without a name', el.outerHTML.slice(0, 80));
    const r = el.getBoundingClientRect();
    const inline = getComputedStyle(el).display === 'inline';
    if (innerWidth < 500 && !inline && (r.height < 40 || r.width < 40)) {
      add('WARN', 'small tap target', `${label(el)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
  }
  for (const el of document.querySelectorAll('input:not([type=hidden],[type=submit],[type=button]), select, textarea')) {
    if (shown(el) && !el.labels?.length && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')) {
      add('ERROR', 'field without a label', el.name || el.type);
    }
  }

  const text = document.body.innerText;
  const holes = text.match(/lorem ipsum|\[[A-Z][A-Z0-9 _-]{2,}\]|your (?:company|text|headline) here/gi);
  if (holes) add('ERROR', 'placeholder text', [...new Set(holes)].slice(0, 5).join(', '));

  // Contrast is only computed where the background is a plain color.
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 })
    .getContext('2d', { willReadFrequently: true });
  const rgba = (c) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = c;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
  const lum = (c) => {
    const [r, g, b] = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  let unknown = 0;
  const done = new Set();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement;
    if (!walk.currentNode.data.trim() || done.has(el) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue;
    done.add(el);
    if (!shown(el)) continue;
    if (opacity(el) < 0.1) { add('ERROR', 'text never becomes visible', label(el)); continue; }
    const s = getComputedStyle(el);
    const size = parseFloat(s.fontSize);
    if (size < 12) add('WARN', 'text under 12px', `${label(el)} ${size}px`);

    const layers = [];
    let plain = true;
    for (let n = el; n; n = n.parentElement) {
      const c = getComputedStyle(n);
      const thin = /(^| )[0-3](\.\d+)?px$/.test(c.backgroundSize); // a drawn underline
      if ((c.backgroundImage !== 'none' && !thin) || c.position === 'absolute' || c.position === 'fixed') { plain = false; break; }
      const b = rgba(c.backgroundColor);
      layers.push(b);
      if (b[3] === 1) break;
    }
    if (!plain) { unknown++; continue; }
    const bg = layers.reverse().reduce((base, l) => over(l, base), [255, 255, 255, 1]);
    const fg = rgba(s.color);
    fg[3] *= opacity(el);
    const [a, b] = [lum(over(fg, bg)), lum(bg)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    const large = size >= 24 || (size >= 18.66 && +s.fontWeight >= 700);
    if (ratio < (large ? 3 : 4.5)) add('ERROR', 'low contrast', `${label(el)} ${ratio.toFixed(2)}:1`);
  }
  if (unknown) add('NOTE', 'contrast to judge by eye', `${unknown} text element(s) on images, gradients or overlays`);
  return found;
}

async function checkView(browser, view) {
  const { name, width, height, ...options } = view;
  const context = await browser.newContext({ viewport: { width, height }, ...options });
  const page = await context.newPage();
  const found = [];
  const add = (level, rule, detail) => found.push({ level, rule, detail });
  const origin = new URL(url).origin;
  const local = (u) => { const p = new URL(u); return p.protocol === 'file:' || p.origin === origin; };

  page.on('pageerror', (e) => add('ERROR', 'script error', e.message.split('\n')[0]));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) add('ERROR', 'console error', m.text().slice(0, 160));
  });
  page.on('requestfailed', (r) => {
    if (r.failure()?.errorText === 'net::ERR_ABORTED') return;
    add(local(r.url()) ? 'ERROR' : 'WARN', 'request failed', r.url().slice(0, 160));
  });
  page.on('response', (r) => {
    if (r.status() >= 400) add(local(r.url()) ? 'ERROR' : 'WARN', `HTTP ${r.status()}`, r.url().slice(0, 160));
  });

  await page.goto(url, { waitUntil: 'load', timeout: 20000 });
  // Scroll through so lazy images load and scroll reveals fire.
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < Math.min(total, 30000); y += height * 0.7) {
    await page.mouse.wheel(0, height * 0.7);
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(1000);
  found.push(...await page.evaluate(inspect));
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(out, `${name}-top.png`) });
  await page.screenshot({ path: path.join(out, `${name}-full.png`), fullPage: true });
  await context.close();
  return found.map((f) => ({ ...f, view: name }));
}

(async () => {
  const { chromium } = loadPlaywright();
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  let results;
  try {
    results = (await Promise.all(VIEWS.map((v) => checkView(browser, v)))).flat();
  } finally {
    await browser.close();
  }

  const merged = new Map();
  for (const r of results) {
    const key = `${r.level}  ${r.rule}${r.detail ? ': ' + r.detail : ''}`;
    if (!merged.has(key)) merged.set(key, new Set());
    merged.get(key).add(r.view);
  }
  const lines = [...merged].sort(([a], [b]) => a.localeCompare(b));
  for (const [line, views] of lines) console.log(`${line}  (${[...views].join(', ')})`);
  const count = (l) => lines.filter(([k]) => k.startsWith(l)).length;
  console.log(`\n${count('ERROR')} error(s), ${count('WARN')} warning(s). Screenshots: ${path.resolve(out)}`);
  process.exitCode = count('ERROR') ? 1 : 0;
})().catch((e) => stop(`Check could not run: ${e.message}`));
