// Joins the price-watch feed (deals-src.json, written by check-prices.mjs) with
// the site catalogue so sale cards get slugs, cutout images and award badges.
//
// The join also carries the fields the sale page filters on — category,
// subcategory, awardCount, awardsWon. They cost nothing here (we already hold
// the catalogue row) and the page cannot recover them on its own.
import fs from 'fs';

const deals = JSON.parse(fs.readFileSync('./src/lib/deals-src.json', 'utf-8'));
const products = JSON.parse(fs.readFileSync('./src/lib/products.json', 'utf-8'));

// Fold accents and drop apostrophes first: the price feed writes "L’Oreal Paris",
// the catalogue "L'Oréal Paris", and neither spelling should fork the join.
const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const bySig = new Map(products.map(p => [norm(p.brand + ' ' + p.name), p]));
// check-prices.mjs keys deals by slug; older feeds carried a Supabase id, so
// the brand + name join stays as the fallback.
const bySlug = new Map(products.map(p => [p.slug, p]));

// The price checker writes retailer names in whatever case the scraper saw
// ("ulta" and "Ulta" both occur), which splits one retailer into two buckets
// the moment anything groups by it. Canonicalise on the way in.
const RETAILERS = { amazon: 'Amazon', ulta: 'Ulta', dermstore: 'Dermstore', sephora: 'Sephora' };
// check-prices.mjs files every shop it has no reader name for under "other",
// and /sale printed that as the retailer ("Other" on 10 of 35 cards on
// 2026-12-30). The ShopMy destination map says where the link lands; every one
// of those 10 was the brand's own store.
const destinations = JSON.parse(fs.readFileSync('./src/lib/shopmy-destinations.json', 'utf-8')).links;
const letters = (s) => norm(s).replace(/ /g, '');
const retailerName = (r, d) => {
  if (!r) return null;
  const key = r.trim().toLowerCase();
  if (key === 'other') {
    const dest = destinations[d.url]?.url;
    let host = null;
    try { host = dest ? new URL(dest).hostname.replace(/^www\./, '') : null; } catch {}
    const b = letters(d.brand).slice(0, 6);
    if (host && b.length >= 3 && letters(host).includes(b)) return 'Brand site';
    return host ?? 'Other';
  }
  return RETAILERS[key] ?? key.replace(/\b[a-z]/g, c => c.toUpperCase());
};

// The price checker reads bare Amazon product URLs; the catalogue's buy links
// carry the Associates tag. Without it a sale card's button earns nothing.
const AMAZON_TAG = 'vettbeauty-20';
const buyUrl = (u) => {
  if (!u || !/^https?:\/\/(www\.)?amazon\.com\//.test(u) || /[?&]tag=/.test(u)) return u;
  return u + (u.includes('?') ? '&' : '?') + 'tag=' + AMAZON_TAG;
};

const unmatched = [];
const items = deals.items.map(d => {
  const p = bySlug.get(d.productId) ?? bySig.get(norm(d.brand + ' ' + d.product));
  if (!p) unmatched.push(`${d.brand} ${d.product}`);
  return {
    brand: d.brand, product: d.product, retailer: retailerName(d.retailer, d),
    was: d.was, now: d.now, percentOff: d.percentOff, url: buyUrl(d.url),
    size: d.size ?? null,
    slug: p?.slug ?? null, image: p?.image ?? null,
    imageCutout: p?.imageCutout ?? false, topAward: p?.topAward ?? null,
    category: p?.category ?? null, subcategory: p?.subcategory ?? null,
    awardCount: p?.awardCount ?? 0, awardsWon: p?.awardsWon ?? [],
  };
}).sort((a, b) => b.percentOff - a.percentOff);

fs.writeFileSync('./src/lib/sale.json', JSON.stringify({ generated: deals.generated, items }, null, 1));

const retailers = [...new Set(items.map(i => i.retailer))].sort().join(', ');
console.log(`sale.json: ${items.length} deals, ${items.filter(i => i.image).length} with catalogue images`);
console.log(`  retailers: ${retailers}`);
console.log(`  categories: ${[...new Set(items.map(i => i.category).filter(Boolean))].sort().join(', ')}`);
if (unmatched.length) {
  // A deal with no catalogue row renders without an image, award or product
  // link. Usually it matched a products.json row that has not been committed.
  console.log(`  ${unmatched.length} deal(s) matched NO catalogue row:`);
  unmatched.forEach(u => console.log(`    - ${u}`));
}
