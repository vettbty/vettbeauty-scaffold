'use client';

import { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';

/* The homepage's first section: the newest award lists as tabs, each a grid of
   its winners with a Shop button on every card (Sascha, 2026-12-19: layout A,
   "Shop grid"). The page resolves everything on the server and passes plain
   data in; this only switches tabs. Every list's cards are in the HTML, the
   inactive ones hidden, so all Shop links are crawlable and no tab waits on a
   fetch. Buy links carry data-buy="home-grid" for BuyClickTracker. */

export interface WinnerCard {
  slug: string;
  brand: string;
  name: string;
  image: string;
  cutout: boolean;
  award: string;
  price: string | null;
  buyLink: string;
  consensus: number; // distinct editorial publications (consensus.ts)
}

export interface WinnerList {
  slug: string;
  title: string;
  short: string; // tab label: the title without a trailing "Awards"
  date: string | null;
  winnerCount: number;
  items: WinnerCard[];
}

export default function LatestWinners({ lists }: { lists: WinnerList[] }) {
  const [active, setActive] = useState(0);
  if (!lists.length) return null;

  return (
    <section aria-labelledby="latest-winners">
      <div role="tablist" aria-label="Latest award lists" className="flex gap-2 mb-4 overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap">
        {lists.map((l, i) => (
          <button
            key={l.slug}
            role="tab"
            id={`tab-${l.slug}`}
            aria-selected={i === active}
            aria-controls={`panel-${l.slug}`}
            onClick={() => setActive(i)}
            className={`shrink-0 whitespace-nowrap min-h-[40px] px-4 rounded-full text-xs font-semibold transition-colors ${
              i === active ? 'bg-charcoal text-white' : 'bg-white text-charcoal hover:bg-cream-dark'
            }`}
          >
            {l.short}{l.date ? ` · ${l.date}` : ''}
          </button>
        ))}
      </div>

      {lists.map((l, i) => (
        <div
          key={l.slug}
          role="tabpanel"
          id={`panel-${l.slug}`}
          aria-labelledby={`tab-${l.slug}`}
          hidden={i !== active}
        >
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {l.items.map((p, j) => (
              <div key={p.slug} className="bg-white rounded-xl p-2.5 flex flex-col gap-1.5">
                <Link href={`/product/${p.slug}`} className="flex flex-col gap-1.5 flex-1">
                  <div className="product-tile relative aspect-square rounded-lg overflow-hidden">
                    <Image
                      src={p.image}
                      alt={`${p.brand} ${p.name}`}
                      className={`w-full h-full ${p.cutout ? 'cutout' : ''}`}
                      fill
                      sizes="(max-width: 639px) 50vw, (max-width: 1023px) 33vw, 25vw"
                      unoptimized={!p.image.startsWith('/')}
                      loading={i === 0 && j < 2 ? 'eager' : 'lazy'}
                      fetchPriority={i === 0 && j === 0 ? 'high' : undefined}
                    />
                    {p.consensus > 1 && (
                      <span className={`absolute top-2 right-2 consensus-badge ${p.consensus >= 3 ? 'consensus-high' : ''} text-[11px] w-6 h-6`} aria-hidden="true">
                        {p.consensus}
                      </span>
                    )}
                  </div>
                  {p.award && (
                    <span className="text-[10px] font-semibold uppercase microcap text-gold line-clamp-1">{p.award}</span>
                  )}
                  <span className="text-xs text-charcoal-light">{p.brand}</span>
                  <span className="text-sm font-semibold text-charcoal leading-snug line-clamp-2">{p.name}</span>
                  {p.consensus > 1 && (
                    <span className="text-[11px] text-charcoal-light">Awarded by {p.consensus} publications</span>
                  )}
                </Link>
                <a
                  href={p.buyLink}
                  target="_blank"
                  rel="sponsored noopener noreferrer"
                  data-buy="home-grid"
                  className="mt-1 flex items-center justify-center min-h-[42px] bg-charcoal text-white rounded-lg text-[13px] font-semibold hover:bg-charcoal-light transition-colors"
                >
                  {p.price ? `Shop · ${p.price}` : 'Shop'}
                </a>
              </div>
            ))}
          </div>
          <Link
            href={`/browse?pub=${l.slug}`}
            className="mt-4 flex items-center justify-center min-h-[46px] border border-charcoal rounded-lg text-sm font-semibold text-charcoal hover:bg-white transition-colors"
          >
            See all {l.winnerCount.toLocaleString()} {l.title} winners →
          </Link>
        </div>
      ))}
    </section>
  );
}
