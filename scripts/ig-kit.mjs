// Instagram post kit: one 1080x1350 slide + caption per product.
//
//   node scripts/ig-kit.mjs <outDir> slug1 slug2 ...
//
// Each slide shows the product photo, the number of 2026 editorial awards it
// won, and the publications. Korean platform rankings are left out (they are
// rankings, not awards: see src/lib/consensus.ts). Prices are left out on
// purpose: they go stale and a wrong price on a post can't be edited.
// Writes <outDir>/NN-<slug>.png and <outDir>/captions.md.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
// require(), not import: resolves a globally installed Playwright too.
const { chromium } = createRequire(import.meta.url)('playwright');

const [outDir, ...slugs] = process.argv.slice(2);
if (!outDir || !slugs.length) {
  console.error('usage: node scripts/ig-kit.mjs <outDir> slug1 slug2 ...');
  process.exit(1);
}
const YEAR = '(2026)';
const KR = ['Glowpick', 'Hwahae', 'Olive Young'];
const products = JSON.parse(fs.readFileSync('src/lib/products.json', 'utf-8'));
const bySlug = new Map(products.map(p => [p.slug, p]));
const font = fs.readFileSync('src/app/fonts/Playfair-SemiBold.ttf').toString('base64');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const titleCase = s => s.replace(/\b([a-z])/g, m => m.toUpperCase());

fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
const captions = [];

for (const [i, slug] of slugs.entries()) {
  const p = bySlug.get(slug);
  if (!p) { console.error(`! no product ${slug}`); process.exitCode = 1; continue; }
  if (!p.buyLink.includes('go.shopmy.us')) console.error(`! ${slug} is not on ShopMy: ${p.buyLink}`);
  const awards = p.awardsWon.filter(a => a.endsWith(YEAR) && !KR.some(k => a.startsWith(k)));
  const pubs = [...new Set(awards.map(a => a.split(' — ')[0].replace(/\s*\(\d{4}\)$/, '')))];
  const brand = titleCase(p.brand);
  const img = fs.readFileSync(path.join('public', p.image)).toString('base64');
  const mime = p.image.endsWith('.png') ? 'png' : p.image.endsWith('.jpg') ? 'jpeg' : 'webp';
  const n = awards.length;
  await page.setContent(`<!doctype html><html><head><style>
    @font-face{font-family:Playfair;src:url(data:font/ttf;base64,${font})}
    *{margin:0;box-sizing:border-box}
    body{width:1080px;height:1350px;background:#FBEFEE;color:#5F3B2A;font-family:Inter,sans-serif;
      display:flex;flex-direction:column;align-items:center;padding:64px 80px 56px}
    .mast{font-family:Playfair;letter-spacing:.32em;font-size:34px}
    .kick{margin-top:14px;font-size:22px;letter-spacing:.18em;text-transform:uppercase;color:#A5745E}
    .ph{flex:1;width:100%;display:flex;align-items:center;justify-content:center;margin:28px 0}
    .ph img{max-width:780px;max-height:640px;object-fit:contain;mix-blend-mode:multiply}
    .n{font-family:Playfair;font-size:64px;line-height:1.05;text-align:center}
    .brand{margin-top:18px;font-size:24px;letter-spacing:.14em;text-transform:uppercase;color:#A5745E}
    .name{font-family:Playfair;font-size:40px;text-align:center;margin-top:6px;line-height:1.15}
    .pubs{margin-top:24px;font-size:22px;text-align:center;color:#75503E;line-height:1.5}
    .cta{margin-top:26px;font-size:20px;letter-spacing:.16em;text-transform:uppercase;border-top:1px solid #D3A08E;padding-top:18px}
  </style></head><body>
    <div class="mast">VETT</div>
    <div class="kick">The 2026 award winners</div>
    <div class="ph"><img src="data:image/${mime};base64,${img}"></div>
    <div class="n">${n} award${n === 1 ? '' : 's'} in 2026</div>
    <div class="brand">${esc(brand)}</div>
    <div class="name">${esc(p.name)}</div>
    <div class="pubs">${pubs.map(esc).join(' · ')}</div>
    <div class="cta">Shop the post · link in bio</div>
  </body></html>`, { waitUntil: 'load' });
  const file = `${String(i + 1).padStart(2, '0')}-${slug}.png`;
  await page.screenshot({ path: path.join(outDir, file) });
  captions.push(`## ${i + 1}. ${brand} ${p.name}\n\nSlide: ${file}\n\n` +
    `${brand} ${p.name} won ${n} beauty award${n === 1 ? '' : 's'} this year: ${pubs.join(', ')}. ` +
    `We count the wins so you don't have to.\n\n` +
    `Shop it at the link in bio (vettbeauty.com/shop).\n\n` +
    `#vettbeauty #beautyawards #${p.category.toLowerCase().replace(/[^a-z]/g, '')} #bestofbeauty #beautyfinds\n\n` +
    `Buy link (already on /shop once posted): ${p.buyLink}\n`);
}
await browser.close();
fs.writeFileSync(path.join(outDir, 'captions.md'),
  `# Vett IG post kit\n\nPost one a day, in this order. Each one is a single slide.\n\n${captions.join('\n')}`);
console.log(`wrote ${captions.length} slides to ${outDir}`);
