import type { RetailPrice } from './data';

// retail-prices.json's `at` field is mostly a shop name ("Sephora"), but the
// scrapers that filled it also wrote their own run notes there, and the product
// page printed them as the retailer: "$258 at marie-claire-beauty-awards-2026
// (publication data-url, fetched 200)". This turns any `at` into a shop name a
// shopper can read, falling back to the shop the price URL points at.

// Notes left by scripts, never a shop name.
const INTERNAL = /fetched|sweep|relink|brand-site|publication|^[a-z]+(?:-[a-z]+)+-20\d\d\b/i;

// Hosts that are a retailer, not the brand's own store.
const HOSTS: Record<string, string> = {
  'amazon.com': 'Amazon', 'amzn.to': 'Amazon', 'ulta.com': 'Ulta', 'sephora.com': 'Sephora',
  'bluemercury.com': 'Bluemercury', 'dermstore.com': 'Dermstore', 'credobeauty.com': 'Credo Beauty',
  'holiholic.com': 'HOLIHOLIC', 'walmart.com': 'Walmart', 'target.com': 'Target',
  'nordstrom.com': 'Nordstrom', 'dodoskin.com': 'DODOSKIN', 'yesstyle.com': 'YesStyle',
  'jolse.com': 'Jolse', 'stylejolly.com': 'StyleJolly', 'shopmissa.com': 'MissA',
  'jomashop.com': 'Jomashop', 'fragrancenet.com': 'FragranceNet', 'shopbop.com': 'Shopbop',
  'zappos.com': 'Zappos', 'us.printemps.com': 'Printemps',
};

// Same shop, spelled several ways by different scrapers.
const ALIASES: Record<string, string> = {
  amazon: 'Amazon', 'dodo skin': 'DODOSKIN', dodoskin: 'DODOSKIN', 'dodoskin.com': 'DODOSKIN',
  holiholic: 'HOLIHOLIC', 'jomashop.com': 'Jomashop', 'fragrancenet.com': 'FragranceNet',
  'exclusive beauty club': 'Exclusive Beauty Club', skinseoul: 'Skin Seoul', 'kiko milano': 'KIKO Milano',
};

const letters = (s: string) => s.normalize('NFD').replace(/[^a-z0-9]/gi, '').toLowerCase();

function fromUrl(url: string, brand: string): string | null {
  let host: string;
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
  if (host === 'go.shopmy.us') return null;
  if (HOSTS[host]) return HOSTS[host];
  const b = letters(brand).slice(0, 6);
  if (b.length >= 3 && letters(host).includes(b)) return "the brand's site";
  return host;
}

export function retailLabel(r: RetailPrice | undefined, brand: string): string | null {
  if (!r?.at) return null;
  const at = r.at.trim();
  if (INTERNAL.test(at)) return fromUrl(r.url, brand);
  const plain = at.replace(/\s*\(brand site[^)]*\)\s*$/i, '');
  return ALIASES[plain.toLowerCase()] ?? plain;
}
