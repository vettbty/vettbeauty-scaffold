import sale from './sale.json';

export interface SaleDeal { slug: string | null; retailer: string | null; was: number; now: number; percentOff: number }

// The /sale page and the product page must quote the same price. Before this,
// a product on /sale (Silver Mirror's mask: $27.60) still showed only the
// award price ($69) on its own page, so the two pages disagreed.
const bySlug = new Map(
  (sale.items as SaleDeal[]).filter(d => d.slug).map(d => [d.slug as string, d]),
);

export function saleFor(slug: string): SaleDeal | undefined {
  return bySlug.get(slug);
}

export const saleChecked = sale.generated;
