#!/usr/bin/env node
/**
 * Finds award-winning products that are currently discounted, and writes the
 * price-watch feed the sale page is built from (src/lib/deals-src.json).
 *
 *   node scripts/check-prices.mjs && node scripts/build-sale.mjs
 *   node scripts/check-prices.mjs --only ulta      # one retailer, writes nothing
 *   node scripts/check-prices.mjs --limit 40       # first 40 targets, writes nothing
 *
 * Runs daily in GitHub Actions (.github/workflows/sale.yml), so it needs no
 * secrets: everything comes from files committed here. Ported 2026-12-19 from
 * the old vettbeauty repo's check-prices.mjs, which read Supabase and had to be
 * run by hand on Sascha's Mac.
 *
 * Targets: products.json rows with a publication price whose buy link lands on
 * Ulta, Amazon or Dermstore. A ShopMy link is priced off the retailer page in
 * src/lib/shopmy-destinations.json, not by fetching go.shopmy.us, because each
 * of those fetches counts as a ShopMy click. A ShopMy link with no stored
 * destination is followed once and the destination is saved.
 *
 * The reference price is what the awarding publication printed, so the page
 * says "below the price <publication> listed" rather than claiming a live RRP.
 *
 * A page that cannot be read is not evidence that a sale ended. Where the old
 * script refused to publish anything when a retailer walled it, this one keeps
 * that product's previous deal (still subject to the 14-day rule) and publishes
 * the rest. Amazon walls datacenter IPs, so in Actions its deals ride on the
 * last run that could read Amazon and age out after 14 days.
 */
import { readFileSync, writeFileSync } from "node:fs";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
/**
 * A User-Agent on its own is what a scraper sends; a browser sends these too.
 * Amazon serves a 3,781-byte bot challenge to the former and the real listing
 * to the latter, which is the whole of what went wrong on 2026-09-01.
 * check-amazon-links.sh has always sent the full set — this file had not.
 */
const HEADERS = {
  "User-Agent": UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Upgrade-Insecure-Requests": "1",
};

/** Below this, a difference is rounding or a size variant — not a sale. */
const MIN_DISCOUNT = 0.15;
/** Above this, it is almost certainly a different size or a data error. */
const MAX_BELIEVABLE = 0.75;
// A sale is short. A price that has sat below the award price for longer than
// this is the retailer's everyday price (or a smaller size), not a sale, and
// Sascha does not want it on the page (ruled 2026-10-12). The clock restarts
// when the price falls a further 10%.
const MAX_SALE_DAYS = 14;
const FRESH_DROP = 0.1;

/**
 * A page that answered 200 but is a bot check, not a listing.
 *
 * WHY THIS EXISTS. On 2026-09-01 every Amazon fetch returned HTTP 200 with a
 * 3,781-byte "not a robot" page: no price, no error, nothing that looked like a
 * failure. The run reported `priced 536, unreachable 9` — better numbers than
 * the day before — while Amazon deals fell 23 -> 12 -> 3 across two runs, and
 * it overwrote a good deals.json with the wreckage. A wall has to be named to
 * be counted, otherwise it reads as "this product simply isn't on sale".
 */
const WALL = /Enter the characters you see|api-services-support@amazon|Robot Check|automated access/i;
/**
 * Weaker wording that also turns up in the reCAPTCHA config every Dermstore
 * listing ships, so it only counts on a page too small to be a listing. A
 * challenge is a few KB; a real product page is hundreds. Trusting the words
 * alone marked all of Dermstore blocked in testing.
 */
const WALL_IF_TINY = /not a robot|captcha/i;
const TINY = 120_000;
const isBlocked = (html) => WALL.test(html) || (html.length < TINY && WALL_IF_TINY.test(html));

const arg = (k) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : null);
const limitArg = Number(arg("--limit")) || 0;
const onlyArg = String(arg("--only") || "").toLowerCase();
const partial = Boolean(limitArg || onlyArg);
const CHECKABLE = /ulta\.com|amazon\.com|dermstore\.com/i;
const shopOf = (u) => String(u || "").toLowerCase().match(/ulta|amazon|dermstore/)?.[0] || "other";
// A ShopMy link not yet resolved is bucketed by the retailer ShopMy names, so an
// Amazon lock also stops it from following ShopMy links into Amazon.
const shopKey = (t) => shopOf(t.pageUrl || dest.links[t.buyLink]?.via || "");

const products = JSON.parse(readFileSync("src/lib/products.json", "utf8"));
const DEST = "src/lib/shopmy-destinations.json";
const dest = JSON.parse(readFileSync(DEST, "utf8"));
const LEDGER = "src/lib/sale-first-seen.json";
const firstSeen = JSON.parse(readFileSync(LEDGER, "utf8"));
const saleExcluded = new Set(Object.keys(JSON.parse(readFileSync("src/lib/sale-exclusions.json", "utf8")).exclude));
const FEED = "src/lib/deals-src.json";
let previous = { items: [] };
try { previous = JSON.parse(readFileSync(FEED, "utf8")); } catch { /* first run */ }
const today = new Date().toISOString().slice(0, 10);
const daysSince = (d) => Math.round((Date.parse(today) - Date.parse(d)) / 864e5);

/** Drop affiliate/tracking params from a resolved retailer URL; keep Ulta's ?sku=. */
function cleanRetailerUrl(u) {
  try {
    const x = new URL(u);
    const sku = x.searchParams.get("sku");
    x.search = sku ? `?sku=${sku}` : "";
    x.hash = "";
    return x.toString();
  } catch { return u; }
}

// Which awarded products can be priced, and from which page?
const targets = [];
let unresolved = 0;
for (const p of products) {
  if (!(Number(p.price) > 0) || !p.buyLink) continue; // no reference price, no comparison
  let pageUrl = null, needsResolve = false;
  if (/go\.shopmy\.us/.test(p.buyLink)) {
    const d = dest.links[p.buyLink];
    if (d?.url) pageUrl = d.url;
    else if (!d) { needsResolve = true; unresolved++; } // a new ShopMy link: follow it once
    else if (d.via && /ulta|amazon|dermstore/i.test(d.via)) { needsResolve = true; unresolved++; }
    else continue; // lands on a shop this script cannot read
  } else if (CHECKABLE.test(p.buyLink)) pageUrl = p.buyLink;
  else continue;
  targets.push({ ...p, pageUrl, needsResolve });
}
console.log(`${targets.length} awarded products can be priced (Ulta / Amazon / Dermstore); ${unresolved} ShopMy link(s) to resolve once\n`);

const num = (a, b) => Number((b ? `${a}.${b}` : a).replace(/,/g, ""));

/**
 * The price in Amazon's buy box, and only that one.
 *
 * WHY AMAZON GETS ITS OWN READER. A product page carries dozens of prices —
 * subscribe-and-save, per-ounce, used offers, the "customers also bought" strip
 * — and the generic patterns below match whichever appears first in the markup,
 * which is not reliably the one being charged. Worse, on 2026-09-01 none of
 * them matched at all: the buy-box figure sits in a `priceToPay` span whose
 * `a-offscreen` child is empty, so every Amazon page read as "no price". These
 * anchor on the buy box itself.
 */
function amazonPrice(html) {
  const candidates = [
    /id="apex-pricetopay-accessibility-label"[^>]*>\s*\$([\d,]+\.\d{2})/i,
    /class="[^"]*priceToPay[^"]*"[\s\S]{0,400}?a-price-whole">([\d,]+)<span class="a-price-decimal">[\s\S]{0,80}?a-price-fraction">(\d{2})/i,
    /"displayPrice"\s*:\s*"\$([\d,]+\.\d{2})"/i,
    /id="priceblock_ourprice"[^>]*>\s*\$?([\d,]+\.\d{2})/i,
  ];
  for (const re of candidates) {
    const m = html.match(re);
    if (m) return num(m[1], m[2]);
  }
  return null;
}

/**
 * Ulta's price, as charged today.
 *
 * Since ~2026-09-29 the first `"price"` on an Ulta page sits in the JSON-LD
 * offer and holds the LIST price, so the generic reader below reported every
 * live sale as full price (Batiste Light Dry Shampoo: JSON-LD 10.99, real
 * 7.69) and the 09-29/09-30 sweeps lost 40–75 real deals. The selling price is
 * on the `"productSku":…,"price":…` object (matched to the ?sku= in the URL
 * when there is one) and on the afterpay block. Never `salePrice` — that is the
 * Auto-Replenish rate, ~5% under the real price.
 */
function ultaPrice(html, url) {
  const sku = url.match(/[?&]sku=(\d+)/)?.[1];
  if (sku) {
    const m = html.match(new RegExp(`"productSku"\\s*:\\s*"${sku}"\\s*,\\s*"price"\\s*:\\s*"?([\\d,]+\\.\\d{2})`));
    if (m) return num(m[1]);
  }
  const m =
    html.match(/"productSku"\s*:\s*"\d+"\s*,\s*"price"\s*:\s*"?([\d,]+\.\d{2})/) ||
    html.match(/"afterpay"\s*:\s*\{[^}]*?"price"\s*:\s*([\d,]+(?:\.\d+)?)/);
  return m ? num(m[1]) : null;
}

/**
 * Dermstore's one-time price for the SKU the link lands on.
 *
 * The generic reader wants two decimals, and Dermstore's JSON-LD prints whole
 * dollars bare (`"price":26`), so it skipped the real offer and took the first
 * two-decimal "price" further down — a recommended product's (Briogeo Farewell
 * Frizz read as 18.99, La Roche-Posay's price; page said $26.00). On 2026-10-12
 * all six Dermstore "deals" were false this way. Read the Offer for the SKU in
 * the URL, and stop before priceSpecification: that one is Auto-Replenish.
 * No Offer (e.g. the /c/we-dont-stock-this-brand/ landing) means no price.
 */
/**
 * Ulta's own list ("was") price for the SKU, e.g. "productListPrice":"$29.99".
 *
 * The catalogue price is the award publication's price, which can be a
 * different pack or size than the Ulta SKU the link lands on. On 2027-01-02
 * Grüns Immün showed as $80 -> $23.99 (70% off); Ulta's own page said $29.99
 * -> $23.99 (20%). When Ulta prints a list price below the catalogue price,
 * that is the honest "was".
 */
function ultaListPrice(html, url) {
  const sku = url.match(/[?&]sku=(\d+)/)?.[1];
  const near = sku && html.match(new RegExp(`"productSku"\\s*:\\s*"${sku}"[^{}]{0,400}?"productListPrice"\\s*:\\s*"\\$?([\\d,]+\\.\\d{2})"`));
  const m = near || html.match(/"productListPrice"\s*:\s*"\$?([\d,]+\.\d{2})"/);
  return m ? num(m[1]) : null;
}

function dermstorePrice(html, url) {
  const sku = url.match(/\/(\d{6,})\/?(?:[?#]|$)/)?.[1];
  const offer = (id) => html.match(new RegExp(`"@type":"Offer","sku":"${id}"[^{}]*?"price":\\s*"?([\\d,]+(?:\\.\\d+)?)`));
  const m = sku ? offer(sku) : offer("\\d+");
  return m ? num(m[1]) : null;
}

function extractPrice(html, url = "") {
  if (/amazon\./i.test(url)) return amazonPrice(html);
  if (/dermstore\.com/i.test(url)) return dermstorePrice(html, url);
  if (/ulta\.com/i.test(url)) {
    const p = ultaPrice(html, url);
    if (p) return p;
  }
  // Structured data first — it is the retailer's own machine-readable price.
  const candidates = [
    /"price"\s*:\s*"?([\d,]+\.\d{2})/i,
    /"lowPrice"\s*:\s*"?([\d,]+\.\d{2})/i,
    /priceAmount"?\s*:\s*([\d,]+\.\d{2})/i,
  ];
  for (const re of candidates) {
    const m = html.match(re);
    if (m) return num(m[1], m[2]);
  }
  return null;
}

/**
 * The listing's own title, from the page the price was read off.
 *
 * WHY NOT THE URL. The obvious place to look for a size is the link, and for
 * exactly one of 32 deals that works (Dermstore spells out "2ml-3-month-supply"
 * in the slug). The other 31 cannot: 25 are ShopMy redirects like `p-78145245`,
 * four are Ulta `pimprod` ids and two are Amazon ASINs. None of them name a
 * size, and `B003EMPN7G` even reads as "7G" to a naive size regex. The title of
 * the page we already downloaded is the only place the size reliably exists.
 */
function extractTitle(html) {
  const m =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i) ||
    html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (!m) return null;
  return m[1]
    .replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .replace(/\s*[|\-–—]\s*(Ulta Beauty|Ulta|Amazon\.com|Dermstore).*$/i, "")
    .trim()
    .slice(0, 120);
}

/**
 * A size or variant, pulled out of the listing title.
 *
 * Only reported when the page actually says one. A missing size prints nothing
 * rather than an assumed "full size" — the whole point of showing this is that
 * a −67% line was comparing a 2ml trial against a full-size reference, and
 * guessing would recreate that problem in a new place.
 */
function extractSize(title) {
  if (!title) return null;
  const patterns = [
    /\b\d+(?:\.\d+)?\s?(?:ml|mL|ML)\b/,
    /\b\d+(?:\.\d+)?\s?(?:fl\.?\s?oz|oz)\b/i,
    /\b\d+(?:\.\d+)?\s?g\b/,
    /\b\d+\s?(?:capsules|count|ct|pack|wipes|sheets)\b/i,
    /\b\d+[-\s]month supply\b/i,
    /\b(?:travel|trial|mini|deluxe|jumbo|value)\s?size\b/i,
    /\bmini\b/i,
  ];
  for (const re of patterns) {
    const m = title.match(re);
    if (m) return m[0].replace(/\s+/g, " ").trim();
  }
  return null;
}

const deals = [];
const scoped = onlyArg ? targets.filter((t) => shopKey(t) === onlyArg) : targets;
const list = limitArg ? scoped.slice(0, limitArg) : scoped;
let checked = 0, expired = 0;

/** Per-retailer tallies. A single global number hides a one-retailer outage. */
const stats = {};
const tally = (r) => (stats[r] ??= { attempted: 0, priced: 0, blocked: 0, unreachable: 0, noPrice: 0, deals: 0, kept: 0 });


const sleep = (ms) => new Promise((s) => setTimeout(s, ms));

async function warmAmazon() {
  try {
    const warm = await fetch("https://www.amazon.com/", { headers: HEADERS, redirect: "follow", signal: AbortSignal.timeout(15000) });
    amazonCookies = (warm.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  } catch { /* keep whatever jar we had */ }
}

/**
 * One fetch, with Amazon's session cookies attached when it is an Amazon page.
 */
async function getPage(url) {
  const headers = { ...HEADERS };
  if (/amazon\./i.test(url) && amazonCookies) {
    headers.Cookie = amazonCookies;
    headers["Sec-Fetch-Site"] = "same-origin";
  }
  const r = await fetch(url, { headers, redirect: "follow", signal: AbortSignal.timeout(15000) });
  return { r, html: r.ok ? await r.text() : "" };
}

/**
 * Price one product. Returns why it failed rather than a bare null, because
 * "the retailer says $24" and "we never got to read the page" mean opposite
 * things and the old code could not tell them apart.
 */
async function priceOne(t) {
  try {
    const { r, html } = await getPage(t.pageUrl || t.buyLink);
    if (t.needsResolve && r.url && !/shopmy\.us/.test(r.url)) {
      // Remember where the ShopMy link lands so the next run reads the shop directly.
      const landed = cleanRetailerUrl(r.url);
      const host = new URL(landed).hostname.replace(/^www\./, "");
      dest.links[t.buyLink] = { via: dest.links[t.buyLink]?.via ?? host, url: CHECKABLE.test(landed) ? landed : null };
      if (!CHECKABLE.test(landed)) return { status: "elsewhere" };
      t.pageUrl = landed;
    }
    // 403 / 429 / 503 is a shop refusing us, not a missing page: count it as a
    // wall so the shop gets locked instead of being asked hundreds more times.
    if ([403, 429, 503].includes(r.status)) return { status: "blocked" };
    if (!r.ok) return { status: "unreachable" };
    if (isBlocked(html)) return { status: "blocked" };
    const now = extractPrice(html, r.url || t.pageUrl);
    if (!now) return { status: "noPrice" };
    const listing = extractTitle(html);
    const shopList = /ulta\.com/i.test(r.url || t.pageUrl) ? ultaListPrice(html, r.url || t.pageUrl) : null;
    return { status: "priced", now, listing, size: extractSize(listing), shopList };
  } catch {
    return { status: "unreachable" };
  }
}

/** Amazon gets a longer, jittered pause; a metronomic 1.1s tripped its limiter. */
const pause = (shop) => sleep(shop === "amazon" ? 2600 + Math.random() * 2400 : 1100);

/**
 * Stop asking a retailer that has started refusing everything.
 *
 * check-amazon-links.sh has always worked this way, and the reason applies with
 * more force here: "a blocked IP helps nobody, and the affiliate account matters
 * more than the report." Pushing through a challenge does not get the prices, it
 * just deepens the block — on 2026-09-01, retrying 225 walled pages took Amazon
 * from 16 blocked to 159. Once a shop is locked its unread deals are carried
 * over from the last run, so there is nothing left to gain by continuing.
 */
// Timeouts count too: from GitHub/cloud IPs Amazon mostly just hangs (20/20
// pages timed out from a datacenter on 2026-12-19, 4m38s for 20 pages).
const WALL_STREAK = 8;
const streak = {};
const locked = new Set();
function noteWall(shop, wasWalled) {
  if (!wasWalled) { streak[shop] = 0; return; }
  streak[shop] = (streak[shop] || 0) + 1;
  if (streak[shop] >= WALL_STREAK && !locked.has(shop)) {
    locked.add(shop);
    console.log(`\n${shop}: ${WALL_STREAK} challenges in a row — backing off for the rest of this run.`);
  }
}

/** Products whose page never yielded a price, after every retry. */
const unread = new Set();

function record(t, shop, out) {
  const s = tally(shop);
  if (out.status === "elsewhere") { s.attempted--; return; }
  if (out.status !== "priced") {
    s[out.status === "blocked" ? "blocked" : out.status === "noPrice" ? "noPrice" : "unreachable"]++;
    unread.add(t.slug);
    return;
  }
  checked++;
  s.priced++;
  // The shop's own list price wins when it is lower: the award price may be
  // for a bigger pack than the SKU we read (see ultaListPrice).
  const was = out.shopList && out.shopList < Number(t.price) ? out.shopList : Number(t.price);
  const off = (was - out.now) / was;
  if (off < MIN_DISCOUNT) { delete firstSeen.seen[t.slug]; return; }
  if (off > MAX_BELIEVABLE) return;
  if (saleExcluded.has(t.slug)) return;
  const seen = firstSeen.seen[t.slug];
  if (!seen || out.now <= seen.price * (1 - FRESH_DROP)) firstSeen.seen[t.slug] = { since: today, price: +out.now.toFixed(2) };
  if (daysSince(firstSeen.seen[t.slug].since) > MAX_SALE_DAYS) { expired++; return; }
  deals.push({
    productId: t.slug,
    brand: t.brand,
    product: t.name,
    retailer: shop,
    was: +was.toFixed(2),
    now: +out.now.toFixed(2),
    percentOff: Math.round(off * 100),
    // The catalogue's buy link (ShopMy where there is one), never the page we read.
    url: t.buyLink,
    size: out.size,
    listing: out.listing,
  });
  s.deals++;
}

/**
 * Stop starting new pages after RUN_BUDGET_MS. The first Actions run sat past
 * 47 minutes; whatever is left is treated as unread, so its deals carry over.
 */
const RUN_BUDGET_MS = 30 * 60_000;
const startedAt = Date.now();
const outOfTime = () => Date.now() - startedAt > RUN_BUDGET_MS;

await warmAmazon();

// First pass. Anything that did not come back with a price is parked, not
// concluded — a page we failed to read says nothing about whether the product
// is on sale.
let queue = [];
for (const t of list) {
  const shop = shopKey(t);
  tally(shop).attempted++;
  if (locked.has(shop) || outOfTime()) { record(t, shop, { status: "blocked" }); continue; }
  const out = await priceOne(t);
  const s2 = shopKey(t);
  noteWall(s2, out.status === "blocked" || out.status === "unreachable");
  if (out.status === "priced" || out.status === "elsewhere") record(t, s2, out);
  else queue.push({ t, shop: s2 });
  await pause(s2);
}

// Retry passes: on 2026-09-01 a single missed read per page was being
// published as "this sale ended" for seven live offers.
for (let round = 1; round <= 2 && queue.length; round++) {
  const retryable = outOfTime() ? [] : queue.filter(({ shop }) => !locked.has(shop));
  for (const { t, shop } of queue) if (locked.has(shop) || outOfTime()) record(t, shop, { status: "blocked" });
  if (!retryable.length) { queue = []; break; }
  console.log(`retry ${round}: ${retryable.length} unread`);
  await sleep(20000);
  await warmAmazon();
  const still = [];
  for (const { t, shop } of retryable) {
    if (locked.has(shop) || outOfTime()) { record(t, shop, { status: "blocked" }); continue; }
    const out = await priceOne(t);
    noteWall(shop, out.status === "blocked" || out.status === "unreachable");
    if (out.status === "priced" || out.status === "elsewhere" || round === 2) record(t, shop, out);
    else still.push({ t, shop });
    await pause(shop);
  }
  queue = still;
}

/**
 * Keep what could not be re-read. A previous deal whose page was walled or
 * failed this run stays on the page, unless it has passed the 14-day rule or
 * the catalogue no longer prices it. A retailer that answered and showed full
 * price is a real ending; one that did not answer tells us nothing.
 */
const bySlug = new Map(products.map((p) => [p.slug, p]));
const fresh = new Set(deals.map((d) => d.productId));
for (const d of previous.items ?? []) {
  if (fresh.has(d.productId) || !unread.has(d.productId) && list.some((t) => t.slug === d.productId)) continue;
  const p = bySlug.get(d.productId);
  // d.was is the award price, or a lower shop list price (ultaListPrice).
  if (!p || d.was > Number(p.price) || saleExcluded.has(d.productId)) continue;
  const seen = firstSeen.seen[d.productId];
  if (!seen || daysSince(seen.since) > MAX_SALE_DAYS) { expired++; continue; }
  deals.push({ ...d, url: p.buyLink });
  tally(shopOf(d.retailer)).kept++;
}

deals.sort((a, b) => b.percentOff - a.percentOff);
console.log(`${expired} discounted product(s) left off: below the award price for more than ${MAX_SALE_DAYS} days`);
console.log(`priced ${checked}, unread ${unread.size}, on sale ${deals.length}\n`);

const before = {};
for (const d of previous.items ?? []) before[shopOf(d.retailer)] = (before[shopOf(d.retailer)] || 0) + 1;
console.log("  retailer    attempted  priced  blocked  noprice  unreach   deals    kept  (was)");
for (const [shop, s] of Object.entries(stats).sort()) {
  console.log(
    `  ${shop.padEnd(11)}${String(s.attempted).padStart(9)}${String(s.priced).padStart(8)}` +
      `${String(s.blocked).padStart(9)}${String(s.noPrice).padStart(9)}${String(s.unreachable).padStart(9)}` +
      `${String(s.deals).padStart(8)}${String(s.kept).padStart(8)}  (${before[shop] ?? "-"})`
  );
}

// Learned ShopMy destinations are saved even on a partial run: they are facts
// about the links, not about prices.
writeFileSync(DEST, JSON.stringify(dest, null, 1) + "\n");

if (partial) {
  console.log(`\n--limit/--only: partial run, ${FEED} and ${LEDGER} left alone.`);
  for (const d of deals) console.log(`  ${String(d.percentOff).padStart(3)}% off  ${(d.brand + " " + d.product).slice(0, 44).padEnd(46)} $${d.was} -> $${d.now}  (${d.retailer})`);
  process.exit(0);
}

writeFileSync(LEDGER, JSON.stringify(firstSeen, null, 1) + "\n");
writeFileSync(
  FEED,
  JSON.stringify(
    {
      _README:
        "Award-winning products currently below the price the awarding publication printed. Produced by scripts/check-prices.mjs from Ulta/Amazon/Dermstore product pages. Reference price is the publication's, so it may be months old — the site wording reflects that.",
      generated: today,
      items: deals,
    },
    null,
    1
  ) + "\n"
);

console.log();
for (const d of deals) {
  console.log(
    `  ${String(d.percentOff).padStart(3)}% off  ${(d.brand + " " + d.product).slice(0, 44).padEnd(46)} $${d.was} -> $${d.now}  (${d.retailer})`
  );
}
