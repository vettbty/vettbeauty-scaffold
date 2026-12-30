// Instagram series kits: 1080x1350 slides + captions.md.
//
//   node scripts/ig-series.mjs <spec.json> <outDir>
//
// spec.json is { "series": "consensus", "posts": [{ "slug": "..." }] }
//   "Won 3+ awards": one product a post, headline "N magazines agree".
// or          { "series": "versus", "posts": [{ "title": "Brow gel vs. brow pencil",
//                 "a": { "slug": "...", "pick": "Pick it if ..." }, "b": { ... },
//                 "question": "Gel or pencil?" }] }
//   "Winner vs. winner": two award winners on one slide, who each one suits.
//
// The count is distinct editorial publications in 2026 (consensusCount in
// src/lib/consensus.ts), so Allure Best of Beauty + Allure Readers' Choice is
// one Allure and the Korean platform rankings never count. Prices are left
// out on purpose: they go stale and a post can't be edited.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { consensusCount, publicationOf, CONSUMER_PLATFORMS } from '../src/lib/consensus.ts';
const { chromium } = createRequire(import.meta.url)('playwright');

const [specFile, outDir] = process.argv.slice(2);
if (!specFile || !outDir) {
  console.error('usage: node scripts/ig-series.mjs <spec.json> <outDir>');
  process.exit(1);
}
const spec = JSON.parse(fs.readFileSync(specFile, 'utf-8'));
const YEAR = '(2026)';
const products = JSON.parse(fs.readFileSync('src/lib/products.json', 'utf-8'));
const bySlug = new Map(products.map(p => [p.slug, p]));
const font = fs.readFileSync('src/app/fonts/Playfair-SemiBold.ttf').toString('base64');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const titleCase = s => s.replace(/(^|[\s/-])(\p{Ll})/gu, (m, a, c) => a + c.toUpperCase());

function load(slug) {
  const p = bySlug.get(slug);
  if (!p) throw new Error(`no product ${slug}`);
  if (!p.buyLink.includes('go.shopmy.us')) console.error(`! ${slug} is not on ShopMy: ${p.buyLink}`);
  const awards = p.awardsWon.filter(a => a.endsWith(YEAR));
  const pubs = [...new Set(awards.map(publicationOf)
    .filter(x => x && !CONSUMER_PLATFORMS.includes(x)))];
  const n = consensusCount(awards);
  const img = fs.readFileSync(path.join('public', p.image)).toString('base64');
  const mime = p.image.endsWith('.png') ? 'png' : p.image.endsWith('.jpg') ? 'jpeg' : 'webp';
  return { ...p, brandT: titleCase(p.brand), pubs, n, src: `data:image/${mime};base64,${img}` };
}

const css = `
  @font-face{font-family:Playfair;src:url(data:font/ttf;base64,${font})}
  *{margin:0;box-sizing:border-box}
  body{width:1080px;height:1350px;background:#FBEFEE;color:#5F3B2A;font-family:Inter,sans-serif;
    display:flex;flex-direction:column;align-items:center;padding:64px 72px 56px}
  .mast{font-family:Playfair;letter-spacing:.32em;font-size:34px}
  .kick{margin-top:14px;font-size:22px;letter-spacing:.18em;text-transform:uppercase;color:#A5745E}
  .brand{font-size:24px;letter-spacing:.14em;text-transform:uppercase;color:#A5745E}
  .pubs{font-size:22px;text-align:center;color:#75503E;line-height:1.5}
  .cta{margin-top:26px;font-size:20px;letter-spacing:.16em;text-transform:uppercase;border-top:1px solid #D3A08E;padding-top:18px}
  img{object-fit:contain;mix-blend-mode:multiply}`;

function consensusSlide(p) {
  return `<!doctype html><html><head><style>${css}
    .ph{flex:1;width:100%;display:flex;align-items:center;justify-content:center;margin:24px 0}
    .ph img{max-width:760px;max-height:600px}
    .n{font-family:Playfair;font-size:76px;line-height:1.05;text-align:center}
    .brand{margin-top:22px}
    .name{font-family:Playfair;font-size:40px;text-align:center;margin-top:6px;line-height:1.15}
    .pubs{margin-top:22px}
  </style></head><body>
    <div class="mast">VETT</div>
    <div class="kick">Won 3+ awards · 2026</div>
    <div class="ph"><img src="${p.src}"></div>
    <div class="n">${p.n} magazines agree</div>
    <div class="brand">${esc(p.brandT)}</div>
    <div class="name">${esc(p.name)}</div>
    <div class="pubs">${p.pubs.map(esc).join(' · ')}</div>
    <div class="cta">Shop the post · link in bio</div>
  </body></html>`;
}

function versusSlide(post, a, b) {
  const col = (p, pick) => `<div class="col">
      <div class="ph"><img src="${p.src}"></div>
      <div class="brand">${esc(p.brandT)}</div>
      <div class="name">${esc(p.name)}</div>
      <div class="n">${p.n} magazines</div>
      <div class="pubs">${p.pubs.map(esc).join(' · ')}</div>
      <div class="pick">${esc(pick)}</div>
    </div>`;
  return `<!doctype html><html><head><style>${css}
    .title{font-family:Playfair;font-size:58px;text-align:center;margin-top:30px;line-height:1.1}
    .row{flex:1;width:100%;display:flex;gap:28px;margin-top:30px;position:relative}
    .col{flex:1;display:flex;flex-direction:column;align-items:center;text-align:center}
    .ph{height:560px;width:100%;display:flex;align-items:center;justify-content:center}
    .ph img{max-width:440px;max-height:540px}
    .brand{margin-top:18px;font-size:20px}
    .name{font-family:Playfair;font-size:30px;margin-top:6px;line-height:1.15;min-height:70px}
    .n{margin-top:14px;font-size:22px;letter-spacing:.12em;text-transform:uppercase}
    .pubs{margin-top:6px;font-size:18px}
    .pick{margin-top:18px;font-size:23px;line-height:1.4;background:#fff;border-radius:14px;padding:16px 18px;width:100%}
    .vs{position:absolute;left:50%;top:240px;transform:translateX(-50%);font-family:Playfair;font-size:40px;
      background:#5F3B2A;color:#FBEFEE;width:84px;height:84px;border-radius:50%;display:flex;align-items:center;justify-content:center}
  </style></head><body>
    <div class="mast">VETT</div>
    <div class="kick">Winner vs. winner · 2026 awards</div>
    <div class="title">${esc(post.title)}</div>
    <div class="row">${col(a, post.a.pick)}<div class="vs">vs</div>${col(b, post.b.pick)}</div>
    <div class="cta">Shop both · link in bio</div>
  </body></html>`;
}

fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
const out = [];
const tag = p => `#${p.category.toLowerCase().replace(/[^a-z]/g, '')}`;

for (const [i, post] of spec.posts.entries()) {
  const nn = String(i + 1).padStart(2, '0');
  if (spec.series === 'consensus') {
    const p = load(post.slug);
    if (p.n < 3) console.error(`! ${p.slug} has only ${p.n} publications in 2026`);
    const file = `${nn}-${p.slug}.png`;
    await page.setContent(consensusSlide(p), { waitUntil: 'load' });
    await page.screenshot({ path: path.join(outDir, file) });
    out.push(`## ${i + 1}. ${p.brandT} ${p.name}\n\nSlide: ${file}\n\n` +
      `${p.n} magazines named the ${p.brandT} ${p.name} a 2026 winner: ${p.pubs.join(', ')}. ` +
      `One award is an opinion. ${p.n} is a pattern.\n\n` +
      `Save this for your next restock. Shop it at the link in bio.\n\n` +
      `#vettbeauty #wonthreeawards #beautyawards ${tag(p)} #bestofbeauty\n\n` +
      `Buy link: ${p.buyLink}\n`);
  } else if (spec.series === 'versus') {
    const a = load(post.a.slug), b = load(post.b.slug);
    const file = `${nn}-${a.slug.split('-')[0]}-vs-${b.slug.split('-')[0]}.png`;
    await page.setContent(versusSlide(post, a, b), { waitUntil: 'load' });
    await page.screenshot({ path: path.join(outDir, file) });
    out.push(`## ${i + 1}. ${post.title}\n\nSlide: ${file}\n\n` +
      `${post.question} Both are 2026 award winners.\n\n` +
      `${a.brandT} ${a.name} (${a.pubs.join(', ')}): ${post.a.pick}\n\n` +
      `${b.brandT} ${b.name} (${b.pubs.join(', ')}): ${post.b.pick}\n\n` +
      `Comment which one is you. Shop both at the link in bio.\n\n` +
      `#vettbeauty #winnervswinner #beautyawards ${tag(a)} #beautycomparison\n\n` +
      `Buy links: ${a.buyLink} , ${b.buyLink}\n`);
  } else throw new Error(`unknown series ${spec.series}`);
}
await browser.close();
const name = spec.series === 'consensus' ? 'Won 3+ awards' : 'Winner vs. winner';
fs.writeFileSync(path.join(outDir, 'captions.md'),
  `# Vett IG series: ${name}\n\nOne post a day, in this order. Each post is a single slide.\n\n${out.join('\n')}`);
console.log(`wrote ${out.length} slides to ${outDir}`);
