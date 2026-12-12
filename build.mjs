#!/usr/bin/env node
// Builds the password-protected site in docs/ from the plain deck in src/.
//
//   node build.mjs              # password from $DECK_PASSWORD, else .password, else asks
//
// Everything in docs/ is encrypted (AES-256-GCM, key from PBKDF2-SHA256):
// the slides and every image and video. src/ and .password never leave this
// machine (see .gitignore). The same password and the same files give the
// same output, so an unchanged video doesn't show up as a change in git.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { createCipheriv, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SRC = join(ROOT, 'src');
const OUT = join(ROOT, 'docs');
const ITERATIONS = 600000;

async function getPassword() {
  if (process.env.DECK_PASSWORD) return process.env.DECK_PASSWORD;
  const f = join(ROOT, '.password');
  if (existsSync(f)) return readFileSync(f, 'utf8').trim();
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const p = (await rl.question('Password for the deck: ')).trim();
  rl.close();
  return p;
}

const password = await getPassword();
if (password.length < 10) { console.error('Use a password of 10 characters or more.'); process.exit(1); }

// Keep the salt between builds, or every file would change on each build.
const metaPath = join(OUT, 'meta.json');
let salt;
if (existsSync(metaPath)) {
  const m = JSON.parse(readFileSync(metaPath, 'utf8'));
  if (m.iterations === ITERATIONS) salt = Buffer.from(m.salt, 'base64');
}
salt ??= randomBytes(16);
const key = pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256');

function encrypt(buf) {
  // Deterministic IV per (key, content): same input, same output, and no IV
  // is ever reused for different content.
  const iv = createHmac('sha256', key).update(buf).digest().subarray(0, 12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  return Buffer.concat([iv, c.update(buf), c.final(), c.getAuthTag()]);
}

// ---------- slides -> one HTML fragment ----------
const deck = JSON.parse(readFileSync(join(SRC, 'deck.json'), 'utf8'));
const css = readFileSync(join(SRC, 'deck.css'), 'utf8')
  .replace(/(^|[\s,>+~(])img(?=[\s,.:\[{)])/g, '$1:is(img,video)');  // rules for img apply to videos too
const media = new Map(readdirSync(join(SRC, 'media')).map(f => [f.replace(/\.[^.]+$/, ''), f]));
const used = new Set();

const attrs = s => Object.fromEntries([...s.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
const blob = url => {
  const id = (url || '').replace('/_blob/', '');
  const f = media.get(id);
  if (!f) throw new Error(`No file in src/media for ${url}`);
  used.add(f);
  return f;
};
const esc = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const FONT_LINK = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap">';

function slideHtml(id) {
  let h = readFileSync(join(SRC, 'slides', `${id}.html`), 'utf8');
  h = h.replace(/<aside>[\s\S]*?<\/aside>/g, '');               // speaker notes stay private
    h = h.replace(/<section\b/, '<section class="slide"').replace(/class="slide"([^>]*?)class="([^"]*)"/, '$1class="slide $2"');

  // live embeds -> sandboxed iframes, started when their slide shows
  h = h.replace(/<x-embed([^>]*)>([\s\S]*?)<\/x-embed>/g, (_, a, body) => {
    const style = attrs(a).style || '';
    const doc = Buffer.from(FONT_LINK + body).toString('base64');
    return `<iframe class="embed" sandbox="allow-scripts" data-embed="${doc}" style="${esc(style)};border:0;background:transparent" title="animated title"></iframe>`;
  });

  // images and videos -> encrypted files, decrypted in the browser
  h = h.replace(/<img\b([^>]*)>/g, (_, a) => {
    const at = attrs(a);
    let style = at.style || '';
    if (at['data-crop']) {
      // "scale x% y%": cover the frame, anchor at x/y, zoom by scale around that point
      const [sc, x, y] = at['data-crop'].split(' ');
      const k = parseFloat(sc) || 1;
      style += `;object-fit:cover;object-position:${x} ${y}`;
      if (k !== 1) {
        const f = 1 - 1 / k, px = parseFloat(x), py = parseFloat(y);
        const r = v => +v.toFixed(3);
        style += `;transform-origin:${x} ${y};scale:${k}` +
          `;clip-path:inset(${r(py * f)}% ${r((100 - px) * f)}% ${r((100 - py) * f)}% ${r(px * f)}%)`;
      }
    }
    const cls = at.class ? ` class="${at.class}"` : '';
    const alt = esc(at.alt || '');
    if (at['data-video']) {
      return `<video${cls} style="${esc(style)}" data-enc-poster="${blob(at.src)}" data-enc-src="${blob(at['data-video'])}" muted loop playsinline preload="none" aria-label="${alt}"></video>`;
    }
    return `<img${cls} style="${esc(style)}" data-enc-src="${blob(at.src)}" alt="${alt}">`;
  });
  return h;
}

const isSkipped = id => /<section\b[^>]*\shidden(?=[\s>=])/.test(readFileSync(join(SRC, 'slides', `${id}.html`), 'utf8'));
const order = [...deck.order];
for (const f of readdirSync(join(SRC, 'slides'))) {
  const id = f.replace(/\.html$/, '');
  if (!order.includes(id)) order.push(id);
}
const skipped = order.filter(isSkipped);
order.splice(0, order.length, ...order.filter(id => !skipped.includes(id)));
if (skipped.length) console.log('skipped (hidden in the deck):', skipped.join(', '));
// page counters ("Selected work — 04 / 09") follow the slides actually shown
const pad = n => String(n).padStart(2, '0');
const fragment = `<style>${css}</style>\n` + order.map((id, i) =>
  slideHtml(id).replace(/(\b)\d{1,2} \/ \d{1,2}(?=\s*<\/p>)/, `$1${pad(i + 1)} / ${pad(order.length)}`)).join('\n');

// ---------- write docs/ ----------
rmSync(join(OUT, 'm'), { recursive: true, force: true });
mkdirSync(join(OUT, 'm'), { recursive: true });
const deckEnc = encrypt(Buffer.from(fragment));
writeFileSync(join(OUT, 'deck.enc'), deckEnc);
for (const f of used) writeFileSync(join(OUT, 'm', f + '.enc'), encrypt(readFileSync(join(SRC, 'media', f))));
writeFileSync(metaPath, JSON.stringify({ v: 1, iterations: ITERATIONS, salt: salt.toString('base64'), title: deck.title, build: createHash('sha256').update(deckEnc).digest('hex').slice(0, 12) }, null, 2) + '\n');
writeFileSync(join(OUT, '.nojekyll'), '');

const unused = [...media.values()].filter(f => !used.has(f));
console.log(`Built docs/: ${order.length} slides, ${used.size} media files encrypted.`);
if (unused.length) console.log(`Not used by any slide (left out): ${unused.join(', ')}`);
