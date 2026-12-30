'use client';

import { useState, useMemo, useRef, useEffect } from 'react';
import type { Product } from '@/lib/data';
import { products2026, shoppable } from '@/lib/static-catalogue';
import { shownPrice } from '@/lib/format';
import { CATEGORIES, OTHER, slugify, subcategoriesOf } from '@/lib/taxonomy';
import { editionOf, editionSlug, REGIONS, regionOf } from '@/lib/record';
import { search, suggest, type Suggestion } from '@/lib/search';
import SaveCount from '@/components/SaveCount';
import Wordmark from '@/components/Wordmark';
import Tile from '@/components/Tile';
import AffiliateNote from '@/components/AffiliateNote';

const categoryMap: Record<string, string> = Object.fromEntries(CATEGORIES.map(c => [c.key, c.label]));

type Sort = 'auto' | 'relevance' | 'awards' | 'price-asc' | 'price-desc' | 'name' | 'brand';
// Accepted values for the sort= and min= URL parameters; anything else is ignored.
const SORTS: Sort[] = ['auto', 'relevance', 'awards', 'price-asc', 'price-desc', 'name', 'brand'];
const MIN_AWARDS = [1, 2, 3, 5];
// Tiles rendered per batch. Search and filters still run over the whole
// catalogue; only the grid is drawn in batches, so a phone parses and hydrates
// 48 tiles on load instead of all ~3,750. More are added as the reader nears
// the end of the grid (or taps "Show more").
const BATCH = 48;
const SHOWN_KEY = 'browse-shown';

export default function Home() {
  const [activeFilter, setActiveFilter] = useState<string>('all');
  const [activeSub, setActiveSub] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<Sort>('auto');
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [sourceMode, setSourceMode] = useState<'any' | 'all'>('any');
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [minAwards, setMinAwards] = useState<number>(1);
  const [brandQuery, setBrandQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const { availableYears, availableSources, availableBrands } = useMemo(() => {
    const years = new Set<string>(); const sources = new Set<string>(); const brands = new Set<string>();
    products2026.forEach(p => {
      brands.add(p.brand);
      p.awardsWon.forEach(a => {
        const y = a.match(/\((\d{4})\)/); if (y) years.add(y[1]);
        const src = editionOf(a); if (src) sources.add(src);
      });
    });
    return {
      availableYears: [...years].sort().reverse(),
      // Newest edition first within each programme.
      availableSources: [...sources].sort((x, y) => {
        const px = x.replace(/ \d{4}$/, ''), py = y.replace(/ \d{4}$/, '');
        return px === py ? y.localeCompare(x) : px.localeCompare(py);
      }),
      availableBrands: [...brands].sort((a, b) => a.localeCompare(b)),
    };
  }, []);

  // Filters live in the URL (?q=&cat=&sub=&brand=&pub=&pubmode=&sort=&year=&min=)
  // so a result can be shared,
  // bookmarked, and survives the back button from a product page. Read once on
  // mount; written with replaceState so typing doesn't stack history entries.
  const [hydrated, setHydrated] = useState(false);
  // The page is prerendered with default filters (so the grid stays in the
  // static HTML); the URL is only known after hydration. useSearchParams would
  // instead push the whole grid behind a Suspense boundary and out of the HTML.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const u = new URLSearchParams(window.location.search);
    const cat = u.get('cat');
    if (cat && categoryMap[cat]) setActiveFilter(cat);
    if (u.get('sub')) setActiveSub(u.get('sub')!);
    if (u.get('q')) setSearchQuery(u.get('q')!);
    if (u.get('brand')) setBrandQuery(u.get('brand')!);
    const pubs = u.get('pub')?.split(',').filter(Boolean) ?? [];
    if (pubs.length) setSelectedSources(availableSources.filter(src => pubs.includes(editionSlug(src))));
    if (u.get('pubmode') === 'all') setSourceMode('all');
    const sort = u.get('sort');
    if (sort && SORTS.includes(sort as Sort)) setSortBy(sort as Sort);
    const year = u.get('year');
    if (year && availableYears.includes(year)) setSelectedYear(year);
    const min = Number(u.get('min'));
    if (MIN_AWARDS.includes(min)) setMinAwards(min);
    setHydrated(true);
  }, [availableSources, availableYears]); // memoised once; runs on mount only
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!hydrated) return;
    const u = new URLSearchParams();
    if (searchQuery.trim()) u.set('q', searchQuery.trim());
    if (activeFilter !== 'all') u.set('cat', activeFilter);
    if (activeFilter !== 'all' && activeSub !== 'all') u.set('sub', activeSub);
    if (brandQuery.trim()) u.set('brand', brandQuery.trim());
    if (selectedSources.length) u.set('pub', selectedSources.map(editionSlug).join(','));
    if (selectedSources.length > 1 && sourceMode === 'all') u.set('pubmode', 'all');
    if (sortBy !== 'auto') u.set('sort', sortBy);
    if (selectedYear !== 'all') u.set('year', selectedYear);
    if (minAwards !== 1) u.set('min', String(minAwards));
    const qs = u.toString();
    window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
  }, [hydrated, searchQuery, activeFilter, activeSub, brandQuery, selectedSources, sourceMode, sortBy, selectedYear, minAwards]);

  const searching = searchQuery.trim() !== '';
  const effectiveSort: Sort = sortBy === 'auto' ? (searching ? 'relevance' : 'awards') : sortBy;

  // Every filter except category/subcategory, so the chips can show counts and
  // the "in all categories" hint can say what a wider search would find.
  const { base, scores, prePub } = useMemo(() => {
    // Browsing shows buyable winners only; a typed search reaches every winner,
    // so a reader looking for a specific product can still find its page.
    let pool: Product[] = searching || brandQuery.trim() ? products2026 : shoppable;
    if (selectedYear !== 'all') pool = pool.filter(p => p.awardsWon.some(a => a.includes(`(${selectedYear})`)));
    if (minAwards > 1) pool = pool.filter(p => p.consensusCount >= minAwards);
    if (brandQuery.trim()) {
      const b = brandQuery.trim().toLowerCase();
      pool = pool.filter(p => p.brand.toLowerCase().includes(b));
    }
    const scores = new Map<string, number>();
    if (searching) {
      // Search the whole catalogue once, then intersect with the pool.
      const inPool = new Set(pool.map(p => p.id));
      const hits = search(products2026, searchQuery).filter(r => inPool.has(r.product.id));
      for (const r of hits) scores.set(r.product.id, r.score);
      pool = hits.map(r => r.product);
    }
    // Publications last: the pool before them feeds the publication counts.
    const prePub = pool;
    if (selectedSources.length) {
      // Year and publication must hold for the same award: "Glowpick, 2026"
      // means a 2026 Glowpick win, not a 2025 Glowpick plus any 2026 award.
      pool = pool.filter(p => {
        const won = new Set(p.awardsWon.filter(a => selectedYear === 'all' || a.includes(`(${selectedYear})`)).map(editionOf));
        return sourceMode === 'all' ? selectedSources.every(src => won.has(src)) : selectedSources.some(src => won.has(src));
      });
    }
    return { base: pool, scores, prePub };
  }, [searching, searchQuery, selectedYear, selectedSources, sourceMode, minAwards, brandQuery]);

  const categoryCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of base) c[p.category] = (c[p.category] ?? 0) + 1;
    return c;
  }, [base]);

  const activeCategory = activeFilter !== 'all' ? categoryMap[activeFilter] : null;

  const subChips = useMemo(() => {
    if (!activeCategory) return [];
    const counts: Record<string, number> = {};
    for (const p of base) if (p.category === activeCategory) counts[p.subcategory] = (counts[p.subcategory] ?? 0) + 1;
    return subcategoriesOf(activeCategory)
      .filter(label => counts[label])
      .map(label => ({ key: slugify(label), label, count: counts[label] }))
      .sort((a, b) => Number(a.label === OTHER) - Number(b.label === OTHER) || b.count - a.count);
  }, [base, activeCategory]);

  const activeSubLabel = subChips.find(c => c.key === activeSub)?.label ?? null;

  // Each publication's count is what ticking it alone would show, within the
  // current category, subcategory and every other filter.
  const sourceCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of prePub) {
      if (activeCategory && p.category !== activeCategory) continue;
      if (activeCategory && activeSubLabel && p.subcategory !== activeSubLabel) continue;
      const inYear = p.awardsWon.filter(a => selectedYear === 'all' || a.includes(`(${selectedYear})`));
      for (const src of new Set(inYear.map(editionOf))) c[src] = (c[src] ?? 0) + 1;
    }
    return c;
  }, [prePub, activeCategory, activeSubLabel, selectedYear]);

  const filteredProducts = useMemo(() => {
    let filtered = base;
    if (activeCategory) filtered = filtered.filter(p => p.category === activeCategory);
    if (activeCategory && activeSubLabel) filtered = filtered.filter(p => p.subcategory === activeSubLabel);
    return [...filtered].sort((a, b) => {
      switch (effectiveSort) {
        case 'relevance': return (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) || b.consensusCount - a.consensusCount;
        case 'price-asc': return (shownPrice(a) ?? Infinity) - (shownPrice(b) ?? Infinity);
        case 'price-desc': return (shownPrice(b) ?? -Infinity) - (shownPrice(a) ?? -Infinity);
        case 'name': return a.name.localeCompare(b.name);
        case 'brand': return a.brand.localeCompare(b.brand);
        default: return b.consensusCount - a.consensusCount;
      }
    });
  }, [base, activeCategory, activeSubLabel, effectiveSort, scores]);

  // How many of filteredProducts the grid draws. Resets to one batch when the
  // filters change; remembered per filter set for this tab, so the back button
  // from a product page returns to a grid as long as the one that was left.
  const filterKey = [searchQuery.trim(), activeFilter, activeSub, brandQuery.trim(), selectedSources.join(','), sourceMode, effectiveSort, selectedYear, minAwards].join('|');
  // The browser restores scroll before the restored batches render, so the
  // scroll position saved on a tile tap is re-applied once they have.
  const [shown, setShown] = useState(BATCH);
  const pendingScroll = useRef<{ y: number; shown: number } | null>(null);
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!hydrated) return;
    let n = BATCH;
    try {
      const saved = JSON.parse(sessionStorage.getItem(SHOWN_KEY) ?? 'null');
      if (saved?.key === filterKey) {
        if (saved.shown > BATCH) n = saved.shown;
        if (typeof saved.y === 'number') pendingScroll.current = { y: saved.y, shown: n };
      }
    } catch {}
    setShown(n);
  }, [hydrated, filterKey]);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!hydrated) return;
    // Wait for the commit that has drawn the restored batches.
    if (pendingScroll.current && shown >= pendingScroll.current.shown) {
      window.scrollTo(0, pendingScroll.current.y);
      pendingScroll.current = null;
    }
    try { sessionStorage.setItem(SHOWN_KEY, JSON.stringify({ key: filterKey, shown })); } catch {}
  }, [hydrated, filterKey, shown]);
  const rememberScroll = () => {
    try { sessionStorage.setItem(SHOWN_KEY, JSON.stringify({ key: filterKey, shown, y: window.scrollY })); } catch {}
  };
  const visibleProducts = filteredProducts.slice(0, shown);
  const hasMore = shown < filteredProducts.length;
  const showMore = () => setShown(s => s + BATCH);

  // Load the next batch while the end of the grid is still ~2 screens away.
  // Re-created after each batch so a sentinel that is still in range fires again.
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) showMore();
    }, { rootMargin: '0px 0px 1500px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, shown]);

  const suggestions = useMemo(() => (searching ? suggest(products2026, searchQuery) : []), [searching, searchQuery]);

  // The tile label names the award that matches the active year and publication
  // filters. It used to always show topAward, so a product kept by the 2026
  // filter for its 2026 win could still be labelled with an older 2025 award.
  const labelFor = (p: Product) => {
    const fits = (a: string) =>
      (selectedYear === 'all' || a.includes(`(${selectedYear})`)) &&
      (!selectedSources.length || selectedSources.includes(editionOf(a)));
    const award = fits(p.topAward) ? p.topAward : p.awardsWon.find(fits) ?? p.topAward;
    return editionOf(award);
  };

  const chooseCategory = (key: string) => { setActiveFilter(key); setActiveSub('all'); };
  const applySuggestion = (s: Suggestion) => {
    if (s.kind === 'brand') setBrandQuery(s.label);
    else {
      const cat = CATEGORIES.find(c => c.label === s.category);
      if (cat) { setActiveFilter(cat.key); setActiveSub(slugify(s.label)); }
    }
    setSearchQuery('');
  };
  const clearAll = () => {
    setActiveFilter('all'); setActiveSub('all'); setSelectedYear('all'); setSelectedSources([]); setSourceMode('any');
    setMinAwards(1); setSearchQuery(''); setBrandQuery(''); setSortBy('auto');
  };
  const anyFilter = activeFilter !== 'all' || selectedYear !== 'all' || selectedSources.length > 0 || minAwards > 1 || searchQuery || brandQuery;
  const outsideCategory = activeCategory ? base.length - (categoryCounts[activeCategory] ?? 0) : 0;

  const chip = (active: boolean) =>
    `shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${active ? 'bg-charcoal text-white' : 'bg-cream-dark text-charcoal-light hover:text-charcoal'}`;

  return (
    <>
      {/* Minimal header */}
      <header className="bg-cream border-b border-cream-dark">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between">
          <Wordmark className="text-xl" />
          <div className="flex items-center gap-1">
          <SaveCount className="ml-2" />
          <button
            aria-label="Search"
            className="p-2 text-charcoal-light hover:text-charcoal"
            onClick={() => searchRef.current?.focus()}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </button>
          </div>
        </div>
      </header>

      {/* 2-line hero */}
      <section className="max-w-2xl mx-auto px-4 pt-8 pb-6 text-center">
        <h1 className="font-serif text-2xl sm:text-3xl font-bold text-charcoal leading-snug">
          Award-winning beauty, verified.
        </h1>
        <button
          onClick={() => gridRef.current?.scrollIntoView({ behavior: 'smooth' })}
          className="mt-3 inline-flex items-center gap-1 text-gold font-semibold text-sm hover:text-gold-dark"
        >
          Browse →
        </button>
      </section>

      {/* Sticky search */}
      <div className="sticky top-0 z-50 bg-cream/95 backdrop-blur-sm px-4 py-2 border-b border-cream-dark">
        <div className="max-w-6xl mx-auto">
          <form role="search" onSubmit={e => { e.preventDefault(); searchRef.current?.blur(); }} className="relative">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-charcoal-light/60 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              ref={searchRef}
              type="search"
              enterKeyHint="search"
              aria-label="Search products"
              placeholder="Try “vitamin c serum”, “Dyson” or “sunscreen”"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') setSearchQuery(''); }}
              className="w-full pl-9 pr-9 py-2.5 bg-white border border-warm-beige/30 rounded-lg text-base sm:text-sm text-charcoal placeholder:text-charcoal-light/60 focus:outline-none focus:border-gold [&::-webkit-search-cancel-button]:hidden"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => { setSearchQuery(''); searchRef.current?.focus(); }}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-full text-charcoal-light hover:text-charcoal hover:bg-cream-dark"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            )}
          </form>
          {suggestions.length > 0 && (
            <div className="flex gap-2 overflow-x-auto mt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {suggestions.map(sg => (
                <button
                  key={`${sg.kind}-${sg.category ?? ''}-${sg.label}`}
                  onClick={() => applySuggestion(sg)}
                  className="shrink-0 px-3 py-1 rounded-full border border-gold/40 bg-white text-xs text-charcoal hover:border-gold"
                >
                  <span className="text-charcoal-light">{sg.kind === 'brand' ? 'Brand' : sg.category}:</span>{' '}
                  <span className="font-medium">{sg.label}</span>{' '}
                  <span className="text-charcoal-light">{sg.count}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Categories, then that category's subcategories */}
      <div className="max-w-6xl mx-auto px-4 py-3">
        <div className="flex gap-2 overflow-x-auto [-webkit-overflow-scrolling:touch] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button onClick={() => chooseCategory('all')} className={chip(activeFilter === 'all')}>All</button>
          {CATEGORIES.map(({ key, label }) => (
            <button key={key} onClick={() => chooseCategory(key)} className={chip(activeFilter === key)}>
              {label}
              {searching && <span className="ml-1 opacity-60">{categoryCounts[label] ?? 0}</span>}
            </button>
          ))}
        </div>
        {subChips.length > 1 && (
          <div className="flex gap-2 overflow-x-auto mt-2 pl-2 border-l-2 border-gold/40 [-webkit-overflow-scrolling:touch] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <button
              onClick={() => setActiveSub('all')}
              className={`shrink-0 px-3 py-1 rounded-full text-xs transition-colors ${!activeSubLabel ? 'bg-gold text-white' : 'bg-white border border-cream-dark text-charcoal-light hover:text-charcoal'}`}
            >
              All {activeCategory}
            </button>
            {subChips.map(c => (
              <button
                key={c.key}
                onClick={() => setActiveSub(c.key)}
                className={`shrink-0 px-3 py-1 rounded-full text-xs transition-colors ${activeSub === c.key ? 'bg-gold text-white' : 'bg-white border border-cream-dark text-charcoal-light hover:text-charcoal'}`}
              >
                {c.label === OTHER ? `Other ${activeCategory}` : c.label}
                <span className="ml-1 opacity-60">{c.count}</span>
              </button>
            ))}
          </div>
        )}
        <div className="flex gap-2 overflow-x-auto mt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <select value={effectiveSort} onChange={e => setSortBy(e.target.value as Sort)} aria-label="Sort"
            className="shrink-0 px-3 py-1.5 bg-white border border-warm-beige/30 rounded-lg text-xs text-charcoal focus:outline-none focus:border-gold">
            {searching && <option value="relevance">Best match</option>}
            <option value="awards">Most awarded</option>
            <option value="price-asc">Price: low to high</option>
            <option value="price-desc">Price: high to low</option>
            <option value="name">Name A–Z</option>
            <option value="brand">Brand A–Z</option>
          </select>
          <select value={selectedYear} onChange={e => setSelectedYear(e.target.value)} aria-label="Award year"
            className="shrink-0 px-3 py-1.5 bg-white border border-warm-beige/30 rounded-lg text-xs text-charcoal focus:outline-none focus:border-gold">
            <option value="all">All years</option>
            {availableYears.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <input
            list="brand-list"
            value={brandQuery}
            onChange={e => setBrandQuery(e.target.value)}
            placeholder="Brand"
            aria-label="Brand"
            className="shrink-0 w-32 px-3 py-1.5 bg-white border border-warm-beige/30 rounded-lg text-xs text-charcoal placeholder:text-charcoal-light/60 focus:outline-none focus:border-gold"
          />
          <datalist id="brand-list">
            {availableBrands.map(b => <option key={b} value={b} />)}
          </datalist>
          <button
            onClick={() => setSourcesOpen(o => !o)}
            aria-expanded={sourcesOpen}
            aria-controls="publication-panel"
            className={`shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs border focus:outline-none ${selectedSources.length ? 'bg-charcoal text-white border-charcoal' : 'bg-white text-charcoal border-warm-beige/30 hover:border-gold'}`}
          >
            {selectedSources.length ? `Publications (${selectedSources.length})` : 'All publications'}
            <svg className={`w-3 h-3 transition-transform ${sourcesOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
          </button>
          <select value={minAwards} onChange={e => setMinAwards(parseInt(e.target.value))} aria-label="Minimum awards"
            className="shrink-0 px-3 py-1.5 bg-white border border-warm-beige/30 rounded-lg text-xs text-charcoal focus:outline-none focus:border-gold">
            <option value={1}>Any awards</option>
            <option value={2}>2+ awards</option>
            <option value={3}>3+ awards</option>
            <option value={5}>5+ awards</option>
          </select>
          {anyFilter && (
            <button onClick={clearAll} className="shrink-0 px-3 py-1.5 text-xs text-gold font-medium">Clear all</button>
          )}
        </div>
        {sourcesOpen && (
          <div id="publication-panel" className="mt-3 bg-white border border-cream-dark rounded-md p-3 shadow-sm">
            <div className="flex items-center justify-between gap-3 mb-2">
              <p className="text-xs font-semibold text-charcoal">Won from</p>
              <div className="inline-flex rounded-full bg-cream-dark p-0.5 text-[11px]" role="radiogroup" aria-label="Match publications">
                {(['any', 'all'] as const).map(m => (
                  <button
                    key={m}
                    role="radio"
                    aria-checked={sourceMode === m}
                    onClick={() => setSourceMode(m)}
                    className={`px-2.5 py-1 rounded-full ${sourceMode === m ? 'bg-white text-charcoal shadow-sm font-medium' : 'text-charcoal-light'}`}
                  >
                    {m === 'any' ? 'Any of these' : 'All of these'}
                  </button>
                ))}
              </div>
            </div>
            {REGIONS.map(region => {
              const editions = availableSources.filter(src => regionOf(src) === region &&
                (selectedYear === 'all' || src.endsWith(` ${selectedYear}`) || selectedSources.includes(src)));
              if (!editions.length) return null;
              return (
                <div key={region} className="mt-2 first:mt-0">
                  <p className="eyebrow text-[11px] text-gold mb-1">{region === 'Korea' ? 'Korea' : `${region} editions`}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4">
                    {editions.map(src => {
                      const checked = selectedSources.includes(src);
                      const n = sourceCounts[src] ?? 0;
                      return (
                        <label key={src} className={`flex items-center gap-2 py-1.5 text-xs cursor-pointer ${n || checked ? 'text-charcoal' : 'text-charcoal-light/50'}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setSelectedSources(cur => checked ? cur.filter(x => x !== src) : [...cur, src])}
                            className="w-4 h-4 accent-gold"
                          />
                          <span className="flex-1">{src}</span>
                          <span className="text-charcoal-light tabular-nums">{n}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            <div className="flex justify-between items-center mt-2 pt-2 border-t border-cream-dark">
              <button onClick={() => setSelectedSources([])} disabled={!selectedSources.length} className="text-xs text-gold font-medium disabled:opacity-40">Clear publications</button>
              <button onClick={() => setSourcesOpen(false)} className="text-xs font-semibold text-charcoal">Done</button>
            </div>
          </div>
        )}
        {selectedSources.length > 0 && !sourcesOpen && (
          <div className="flex flex-wrap gap-2 mt-2">
            {selectedSources.map(src => (
              <button
                key={src}
                onClick={() => setSelectedSources(cur => cur.filter(x => x !== src))}
                aria-label={`Remove ${src}`}
                className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full bg-gold/15 text-[11px] text-charcoal hover:bg-gold/25"
              >
                {src}
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            ))}
            {selectedSources.length > 1 && (
              <span className="text-[11px] text-charcoal-light self-center">{sourceMode === 'all' ? 'won from all of these' : 'won from any of these'}</span>
            )}
          </div>
        )}
        <p className="text-xs text-charcoal-light mt-2" aria-live="polite">
          {filteredProducts.length.toLocaleString()} {filteredProducts.length === 1 ? 'product' : 'products'}
          {searching && <> for “{searchQuery.trim()}”</>}
          {activeCategory && <> in {activeSubLabel && activeSubLabel !== OTHER ? activeSubLabel : activeCategory}</>}
          {searching && outsideCategory > 0 && (
            <> · <button onClick={() => chooseCategory('all')} className="text-gold font-medium hover:underline">
              {outsideCategory} more in other categories
            </button></>
          )}
        </p>
      </div>

      {/* 2-column grid, no gaps */}
      <div ref={gridRef} className="max-w-6xl mx-auto px-4 pb-10">
        <div onClickCapture={rememberScroll} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-px bg-cream-dark">
          {visibleProducts.map(product => (
            <Tile key={product.id} product={product} label={labelFor(product)} />
          ))}
        </div>
        {hasMore && (
          <div ref={sentinelRef} className="text-center pt-6">
            <button onClick={showMore} className="px-4 py-2 rounded-full bg-cream-dark text-xs font-medium text-charcoal hover:bg-warm-beige/30">
              Show more
            </button>
            <p className="text-[11px] text-charcoal-light mt-2">
              Showing {visibleProducts.length.toLocaleString()} of {filteredProducts.length.toLocaleString()}
            </p>
          </div>
        )}
        {filteredProducts.length === 0 && (
          <div className="text-center py-12">
            <p className="text-sm text-charcoal mb-1">
              {searching ? <>Nothing matches “{searchQuery.trim()}”{activeCategory ? ` in ${activeSubLabel ?? activeCategory}` : ''}.</> : 'No products match these filters.'}
            </p>
            <p className="text-xs text-charcoal-light mb-4">
              {outsideCategory > 0
                ? `${outsideCategory} ${outsideCategory === 1 ? 'match' : 'matches'} in other categories.`
                : 'Try fewer words, a brand name, or a product type like “serum”.'}
            </p>
            <div className="flex justify-center gap-4">
              {outsideCategory > 0 && (
                <button onClick={() => chooseCategory('all')} className="text-gold text-sm font-medium hover:underline">Search all categories</button>
              )}
              <button onClick={clearAll} className="text-gold text-sm font-medium hover:underline">Clear all filters</button>
            </div>
          </div>
        )}
      </div>

      {/* Footer only */}
      <footer className="bg-white border-t border-cream-dark py-6 px-4 text-center">
        <p className="text-xs text-charcoal-light">© Vettbeauty</p>
        <AffiliateNote className="mt-2 max-w-2xl mx-auto" />
      </footer>
    </>
  );
}
