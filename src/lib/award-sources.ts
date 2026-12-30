/* Where each award was published: the publication's own winners page.

   award-sources.json holds two maps, both checked by hand on 2026-12-30 (every
   URL loaded with a 200 and a title naming that year's awards):

   - editions: one winners page per edition ("Allure Best of Beauty 2026"),
     keyed exactly as record.ts's editionOf() names it.
   - categories: for editions the publication split across several pages
     (Glamour, Marie Claire 2026, Cosmopolitan Holy Grail 2026, ELLE Future of
     Beauty 2026, NewBeauty Readers' Choice), the section page that names the
     category, keyed by the category text after " — ". A category the matcher
     could not place on exactly one section falls back to the edition page.

   Every edition in the record has an entry; a new edition with none simply
   shows no link. */
import sources from './award-sources.json';

const editions = sources.editions as Record<string, string>;
const categories = sources.categories as Record<string, Record<string, string>>;

const editionOf = (award: string) => {
  const programme = award.split(' — ')[0].replace(/\s*\(\d{4}\)\s*$/, '').trim();
  const year = award.match(/\((\d{4})\)\s*$/)?.[1];
  return year ? `${programme} ${year}` : programme;
};
const categoryOf = (award: string) => award.split(' — ').slice(1).join(' — ').replace(/\s*\(\d{4}\)\s*$/, '');

/** The publication's page for this award label, or null if none is recorded. */
export function awardSource(award: string): string | null {
  const edition = editionOf(award);
  return categories[edition]?.[categoryOf(award)] ?? editions[edition] ?? null;
}

/** The site's name for a link label: "allure.com", "glowpick.com". */
export function sourceHost(url: string): string {
  return new URL(url).hostname.replace(/^www\./, '');
}
