import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { plants, speciesCache } from '../src/db/schema.ts';
import {
  resolveShowcaseGallery,
  scoreMediaCandidate,
} from '../src/services/plantMedia.service.ts';

const SIGNATURE_STUDIO_IMAGES: Record<string, string> = {
  'monstera-thai-constellation': '/src/assets/images/plant_monstera_thai_1796268361068.jpg',
  'ficus-lyrata': '/src/assets/images/plant_fiddle_leaf_fig_1796268362923.jpg',
  'philodendron-billietiae': '/src/assets/images/plant_philodendron_billietiae_1796268360938.jpg',
  'alocasia-frydek': '/src/assets/images/plant_alocasia_frydek_1796315402864.jpg',
  'anthurium-clarinervium': '/src/assets/images/plant_anthurium_clarinervium_1796268360866.jpg',
  'spathiphyllum-wallisii': '/src/assets/images/plant_peace_lily_1796315402895.jpg',
  'epipremnum-aureum-marble': '/src/assets/images/plant_marble_pothos_1796315404231.jpg',
  'zamioculcas-zamiifolia': '/src/assets/images/plant_zz_gem_1796315404940.jpg',
  'aglaonema-siam-aurora': '/src/assets/images/plant_aglaonema_siam_1796268362091.jpg',
};

const CURATED_FEATURED_SLUGS = new Set<string>([
  // Top 8 signature PictureThis / Planta hero plants
  'monstera-thai-constellation',
  'ficus-lyrata',
  'philodendron-billietiae',
  'alocasia-frydek',
  'anthurium-clarinervium',
  'spathiphyllum-wallisii',
  'epipremnum-aureum-marble',
  'zamioculcas-zamiifolia',
  // Iconic lush indoor & ornamental Thai favorites across categories (total 30)
  'aglaonema-siam-aurora',
  'calathea-orbifolia',
  'philodendron-pink-princess',
  'monstera-adansonii',
  'alocasia-reginula',
  'anthurium-crystallinum',
  'ficus-elastica-tineke',
  'dracaena-trifasciata',
  'philodendron-gloriosum',
  'alocasia-cuprea',
  'caladium-bicolor-thai',
  'peperomia-obtusifolia',
  'dypsis-lutescens',
  'anthurium-andraeanum',
  'echeveria-elegans',
  'haworthia-cooperi',
  'gardenia-jasminoides',
  'jasminum-sambac',
  'hibiscus-rosa-sinensis',
  'plumeria-rubra',
  'epipremnum-pinnatum',
  'astrophytum-asterias',
]);

const WIKI_REJECT_CATEGORY_REGEX =
  /(botanical illustrations|botanical drawings|herbarium|pressed plants|flora of .*illustrations|stamps|postage stamps|curtis|blanco|watercolours|watercolor|lithographs|engravings|woodcuts|diagrams|distribution maps)/i;

function extractCommonsFileTitle(url: string): string | null {
  if (!url) return null;
  if (url.includes('Special:FilePath/')) {
    const raw = url.split('Special:FilePath/')[1]?.split('?')[0] || '';
    try {
      return decodeURIComponent(raw).replace(/_/g, ' ');
    } catch {
      return raw.replace(/_/g, ' ');
    }
  }
  return null;
}

async function resolveCommonsBatch(titles: string[]) {
  const result = new Map<
    string,
    {
      valid: boolean;
      thumbUrl?: string;
      width?: number;
      height?: number;
      categories?: string;
      desc?: string;
    }
  >();

  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      titles: batch.map((t) => `File:${t}`).join('|'),
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      iiurlwidth: '800',
    });

    interface CommonsApiResult {
      query?: {
        normalized?: Array<{ from: string; to: string }>;
        pages?: Record<
          string,
          {
            title: string;
            missing?: boolean;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              width?: number;
              height?: number;
              mime?: string;
              extmetadata?: {
                Categories?: { value?: string };
                ImageDescription?: { value?: string };
              };
            }>;
          }
        >;
      };
    }
    let data: CommonsApiResult | null = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
          signal: AbortSignal.timeout(12000),
          headers: {
            Accept: 'application/json',
            'User-Agent': '3VorBotanicaAI/1.0 (https://3vorbotanica.example)',
          },
        });
        if (res.status === 429 || res.status >= 500) {
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
          continue;
        }
        if (!res.ok) break;
        data = (await res.json()) as CommonsApiResult;
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }

    if (data) {
      const normReverse = new Map<string, string>();
      for (const n of data.query?.normalized || []) {
        normReverse.set(n.to, n.from);
      }

      for (const page of Object.values(data.query?.pages || {})) {
        const origTitle = (normReverse.get(page.title) || page.title).replace(/^File:/i, '');
        const info = page.imageinfo?.[0];
        if (page.missing || !info) {
          result.set(origTitle, { valid: false });
          continue;
        }
        const mime = info.mime || '';
        const width = info.width ?? 0;
        const height = info.height ?? 0;
        const cats = info.extmetadata?.Categories?.value || '';
        const desc = (info.extmetadata?.ImageDescription?.value || '').replace(/<[^>]+>/g, ' ');

        if (!/^image\/(jpeg|png|webp)$/i.test(mime) || width < 450 || height < 320) {
          result.set(origTitle, { valid: false });
          continue;
        }
        if (WIKI_REJECT_CATEGORY_REGEX.test(cats) || WIKI_REJECT_CATEGORY_REGEX.test(desc)) {
          result.set(origTitle, { valid: false });
          continue;
        }

        result.set(origTitle, {
          valid: true,
          thumbUrl: info.thumburl || info.url,
          width,
          height,
          categories: cats,
          desc,
        });
      }
    }

    await new Promise((r) => setTimeout(r, 450));
  }

  return result;
}

function isUrlValidForSpecies(url: string, scientificName: string): boolean {
  if (!url) return false;
  if (url.startsWith('/src/')) return true;
  const tier = url.includes('inaturalist')
    ? 'inat_hq'
    : url.includes('wikimedia') || url.includes('wikipedia')
      ? 'wikipedia_lead'
      : 'commons_standard';
  const score = scoreMediaCandidate({
    url,
    tier,
    targetScientificName: scientificName,
  });
  return score >= 45;
}

function cleanWikiUrlParams(url: string): string {
  if (!url) return url;
  if (url.includes('wikimedia.org/')) {
    return url.split('?')[0];
  }
  return url;
}

async function fetchWikipediaPageImagesBatch(
  binomialTitles: string[]
): Promise<Map<string, { url: string; width?: number; height?: number }>> {
  const out = new Map<string, { url: string; width?: number; height?: number }>();
  for (let i = 0; i < binomialTitles.length; i += 50) {
    const batch = binomialTitles.slice(i, i + 50);
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      titles: batch.join('|'),
      prop: 'pageimages',
      piprop: 'thumbnail|original',
      pithumbsize: '800',
      redirects: '1',
    });

    try {
      const res = await fetch(`https://en.wikipedia.org/w/api.php?${params.toString()}`, {
        signal: AbortSignal.timeout(10000),
        headers: {
          Accept: 'application/json',
          'User-Agent': '3VorBotanicaAI/1.0 (https://3vorbotanica.example)',
        },
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        query?: {
          normalized?: Array<{ from: string; to: string }>;
          redirects?: Array<{ from: string; to: string }>;
          pages?: Record<
            string,
            {
              title: string;
              thumbnail?: { source?: string; width?: number; height?: number };
              original?: { source?: string; width?: number; height?: number };
            }
          >;
        };
      };

      const reverse = new Map<string, string[]>();
      const link = (to: string, from: string) => {
        const list = reverse.get(to) ?? [];
        list.push(from);
        reverse.set(to, list);
      };
      for (const n of data.query?.normalized || []) link(n.to, n.from);
      for (const r of data.query?.redirects || []) link(r.to, r.from);

      for (const page of Object.values(data.query?.pages || {})) {
        const src = page.thumbnail?.source || page.original?.source;
        if (!src) continue;
        const cleanUrl = cleanWikiUrlParams(src);
        const info = {
          url: cleanUrl,
          width: page.original?.width ?? page.thumbnail?.width,
          height: page.original?.height ?? page.thumbnail?.height,
        };
        const queue = [page.title];
        const visited = new Set<string>();
        while (queue.length > 0) {
          const cur = queue.shift()!;
          if (visited.has(cur)) continue;
          visited.add(cur);
          out.set(cur.toLowerCase().replace(/_/g, ' '), info);
          for (const prev of reverse.get(cur) || []) queue.push(prev);
        }
      }
    } catch {
      // continue batch
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return out;
}

async function main() {
  const catalogPath = path.resolve(process.cwd(), 'src/db/verifiedCatalog.json');
  const catalogBySlug = new Map<
    string,
    { imageUrl?: string | null; galleryUrls?: Array<{ url: string; source: string; attribution?: string }> }
  >();
  if (fs.existsSync(catalogPath)) {
    const parsed = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as Array<{
      slug?: string;
      imageUrl?: string | null;
      galleryUrls?: Array<{ url: string; source: string; attribution?: string }>;
    }>;
    for (const entry of parsed) {
      if (entry.slug) catalogBySlug.set(entry.slug, entry);
    }
  }

  const allRows = await db.select().from(plants);
  console.log(`Loaded ${allRows.length} plant records (zero rows will be added or deleted).`);

  // Track original DB state and recover pre-audit catalog URLs for rows cleared by an incomplete run
  const origDbById = new Map<number, { imageUrl: string | null; galleryJson: string }>();
  for (const row of allRows) {
    origDbById.set(row.id, {
      imageUrl: row.imageUrl,
      galleryJson: JSON.stringify(row.galleryUrls || []),
    });
    if (!row.imageUrl) {
      const catEntry = catalogBySlug.get(row.slug);
      if (catEntry?.imageUrl) {
        row.imageUrl = catEntry.imageUrl;
      }
      if ((!row.galleryUrls || row.galleryUrls.length === 0) && catEntry?.galleryUrls?.length) {
        row.galleryUrls = catEntry.galleryUrls as typeof row.galleryUrls;
      }
    }
  }

  // 1. Resolve all Commons Special:FilePath redirects and metadata in batches
  const specialTitles = new Set<string>();
  for (const row of allRows) {
    if (row.imageUrl) {
      const t = extractCommonsFileTitle(row.imageUrl);
      if (t) specialTitles.add(t);
    }
    for (const g of row.galleryUrls || []) {
      const t = extractCommonsFileTitle(g.url);
      if (t) specialTitles.add(t);
    }
  }

  console.log(`Verifying ${specialTitles.size} Special:FilePath images via Wikimedia Commons API...`);
  const commonsMeta = await resolveCommonsBatch(Array.from(specialTitles));
  console.log(`Commons API returned metadata for ${commonsMeta.size}/${specialTitles.size} files.`);

  // 2. Detect duplicate imageUrl shared across multiple distinct species
  const urlUsageCount = new Map<string, typeof allRows>();
  for (const row of allRows) {
    if (!row.imageUrl || row.imageUrl.startsWith('/src/')) continue;
    const base = cleanWikiUrlParams(row.imageUrl);
    const list = urlUsageCount.get(base) ?? [];
    list.push(row);
    urlUsageCount.set(base, list);
  }

  const dropDuplicateIds = new Set<number>();
  for (const [, users] of urlUsageCount.entries()) {
    if (users.length <= 1) continue;
    users.sort((a, b) => {
      const aGenus = a.scientificName.toLowerCase().split(/\s+/)[0] || '';
      const aSpec = a.scientificName.toLowerCase().split(/\s+/)[1] || '';
      const bGenus = b.scientificName.toLowerCase().split(/\s+/)[0] || '';
      const bSpec = b.scientificName.toLowerCase().split(/\s+/)[1] || '';
      const urlL = (a.imageUrl || '').toLowerCase();
      const aScore = (urlL.includes(aGenus) ? 2 : 0) + (aSpec && urlL.includes(aSpec) ? 3 : 0);
      const bScore = (urlL.includes(bGenus) ? 2 : 0) + (bSpec && urlL.includes(bSpec) ? 3 : 0);
      return bScore - aScore || a.id - b.id;
    });
    for (let i = 1; i < users.length; i++) {
      dropDuplicateIds.add(users[i].id);
    }
  }

  let removedBadPrimary = 0;
  let removedBadGalleryItems = 0;
  let upgradedSpecialFilePath = 0;
  let featuredUpdated = 0;
  const rowsNeedingRefetch: Array<{ id: number; slug: string; scientificName: string; priority: number }> = [];
  const pendingUpdates: Array<{
    id: number;
    imageUrl: string | null;
    galleryUrls: typeof allRows[number]['galleryUrls'];
    isFeatured: boolean;
  }> = [];

  for (const row of allRows) {
    let nextImageUrl: string | null = row.imageUrl ? cleanWikiUrlParams(row.imageUrl) : null;
    let nextGallery = [...(row.galleryUrls || [])];
    const nextIsFeatured = CURATED_FEATURED_SLUGS.has(row.slug);

    const studioOverride = SIGNATURE_STUDIO_IMAGES[row.slug];
    if (studioOverride) {
      const filteredFallbacks = nextGallery
        .map((g) => ({ ...g, url: cleanWikiUrlParams(g.url) }))
        .filter((g) => g.url !== studioOverride && isUrlValidForSpecies(g.url, row.scientificName));
      nextImageUrl = studioOverride;
      nextGallery = [{ url: studioOverride, source: 'local', attribution: '3Vor Botanica Studio' }, ...filteredFallbacks];
    } else {
      if (nextImageUrl) {
        if (dropDuplicateIds.has(row.id)) {
          nextImageUrl = null;
          removedBadPrimary++;
        } else {
          const commonsTitle = extractCommonsFileTitle(nextImageUrl);
          if (commonsTitle) {
            const meta =
              commonsMeta.get(commonsTitle) || commonsMeta.get(commonsTitle.replace(/ /g, '_'));
            if (meta) {
              if (!meta.valid || !meta.thumbUrl || !isUrlValidForSpecies(meta.thumbUrl, row.scientificName)) {
                nextImageUrl = null;
                removedBadPrimary++;
              } else {
                nextImageUrl = cleanWikiUrlParams(meta.thumbUrl);
                upgradedSpecialFilePath++;
              }
            } else if (!isUrlValidForSpecies(nextImageUrl, row.scientificName)) {
              nextImageUrl = null;
              removedBadPrimary++;
            }
          } else if (!isUrlValidForSpecies(nextImageUrl, row.scientificName)) {
            nextImageUrl = null;
            removedBadPrimary++;
          }
        }
      }

      const cleanedGallery: typeof nextGallery = [];
      const seenGallery = new Set<string>();
      for (const g of nextGallery) {
        let gUrl = cleanWikiUrlParams(g.url);
        const commonsTitle = extractCommonsFileTitle(gUrl);
        if (commonsTitle) {
          const meta =
            commonsMeta.get(commonsTitle) || commonsMeta.get(commonsTitle.replace(/ /g, '_'));
          if (meta) {
            if (!meta.valid || !meta.thumbUrl) {
              removedBadGalleryItems++;
              continue;
            }
            gUrl = cleanWikiUrlParams(meta.thumbUrl);
          }
        }
        if (!isUrlValidForSpecies(gUrl, row.scientificName)) {
          removedBadGalleryItems++;
          continue;
        }
        if (!seenGallery.has(gUrl)) {
          seenGallery.add(gUrl);
          cleanedGallery.push({ ...g, url: gUrl });
        }
      }
      nextGallery = cleanedGallery;

      if (!nextImageUrl && nextGallery.length > 0) {
        nextImageUrl = nextGallery[0].url;
      }
    }

    const orig = origDbById.get(row.id);
    const imgChanged = nextImageUrl !== (orig ? orig.imageUrl : row.imageUrl);
    const featChanged = nextIsFeatured !== row.isFeatured;
    const galChanged = JSON.stringify(nextGallery) !== (orig ? orig.galleryJson : JSON.stringify(row.galleryUrls || []));

    if (imgChanged || featChanged || galChanged) {
      pendingUpdates.push({
        id: row.id,
        imageUrl: nextImageUrl,
        galleryUrls: nextGallery,
        isFeatured: nextIsFeatured,
      });
      if (featChanged) featuredUpdated++;
    }

    if (!nextImageUrl && (nextIsFeatured || row.isThaiMarket)) {
      rowsNeedingRefetch.push({
        id: row.id,
        slug: row.slug,
        scientificName: row.scientificName,
        priority: nextIsFeatured ? 10000 : row.thaiMarketRank,
      });
    }
  }

  for (let i = 0; i < pendingUpdates.length; i += 20) {
    const chunk = pendingUpdates.slice(i, i + 20);
    await Promise.all(
      chunk.map((u) =>
        db
          .update(plants)
          .set({
            imageUrl: u.imageUrl,
            galleryUrls: u.galleryUrls,
            isFeatured: u.isFeatured,
          })
          .where(eq(plants.id, u.id))
      )
    );
  }

  console.log('Phase 1 clean summary:', {
    removedBadPrimary,
    removedBadGalleryItems,
    upgradedSpecialFilePath,
    featuredUpdated,
    rowsNeedingRefetch: rowsNeedingRefetch.length,
  });

  // 2.5 Fast batch-hydrate ALL plants currently lacking an image via Wikipedia Lead pageimages (50 per call)
  const stillMissingRows = await db.select().from(plants);
  const missingList = stillMissingRows.filter((r) => !r.imageUrl);
  if (missingList.length > 0) {
    const uniqueBinomials = Array.from(
      new Set(
        missingList
          .map((r) =>
            r.scientificName
              .replace(/[×✕]/g, ' ')
              .replace(/['"].*?['"]/g, '')
              .trim()
              .split(/\s+/)
              .slice(0, 2)
              .join('_')
          )
          .filter(Boolean)
      )
    );
    console.log(`Batch-querying Wikipedia pageimages for ${uniqueBinomials.length} species lacking images...`);
    const wikiMap = await fetchWikipediaPageImagesBatch(uniqueBinomials);
    const wikiUpdates: Array<{ id: number; imageUrl: string; galleryUrls: typeof stillMissingRows[number]['galleryUrls'] }> = [];
    for (const row of missingList) {
      const key = row.scientificName
        .replace(/[×✕]/g, ' ')
        .replace(/['"].*?['"]/g, '')
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .join(' ')
        .toLowerCase();
      const hit = wikiMap.get(key);
      if (!hit) continue;
      const score = scoreMediaCandidate({
        url: hit.url,
        tier: 'wikipedia_lead',
        targetScientificName: row.scientificName,
        width: hit.width,
        height: hit.height,
      });
      if (score >= 55) {
        wikiUpdates.push({
          id: row.id,
          imageUrl: hit.url,
          galleryUrls: [{ url: hit.url, source: 'inaturalist', attribution: 'Wikipedia (en.wikipedia.org)' }],
        });
      }
    }
    for (let i = 0; i < wikiUpdates.length; i += 25) {
      await Promise.all(
        wikiUpdates.slice(i, i + 25).map((u) =>
          db
            .update(plants)
            .set({ imageUrl: u.imageUrl, galleryUrls: u.galleryUrls })
            .where(eq(plants.id, u.id))
        )
      );
    }
    console.log(`Wikipedia batch restored clean verified lead images for ${wikiUpdates.length}/${missingList.length} plants.`);
  }

  // 3. Re-fetch clean live photos for featured & top Thai market plants still lacking an image (capped at 48)
  const afterWikiMap = new Set(
    (await db.select({ id: plants.id, imageUrl: plants.imageUrl }).from(plants))
      .filter((r) => !r.imageUrl)
      .map((r) => r.id)
  );
  const remainingRefetch = rowsNeedingRefetch.filter((r) => afterWikiMap.has(r.id));
  remainingRefetch.sort((a, b) => b.priority - a.priority);
  const refetchTargets = remainingRefetch.slice(0, 48);
  let refetchedOk = 0;
  for (let i = 0; i < refetchTargets.length; i += 6) {
    const chunk = refetchTargets.slice(i, i + 6);
    await Promise.all(
      chunk.map(async (item) => {
        try {
          const gallery = await resolveShowcaseGallery(item.scientificName);
          const validGallery = gallery.filter((g) =>
            isUrlValidForSpecies(g.url, item.scientificName)
          );
          if (validGallery.length > 0) {
            const best = cleanWikiUrlParams(validGallery[0].url);
            const galleryJson = validGallery.slice(0, 6).map((g) => ({
              url: cleanWikiUrlParams(g.url),
              source: g.source,
              attribution: g.attribution,
            }));
            await db
              .update(plants)
              .set({
                imageUrl: best,
                galleryUrls: galleryJson,
              })
              .where(eq(plants.id, item.id));
            refetchedOk++;
          }
        } catch {
          // leave imageUrl = null if no verified clean photo exists
        }
      })
    );
    await new Promise((r) => setTimeout(r, 200));
  }
  console.log(`Re-fetched clean verified photos for ${refetchedOk}/${refetchTargets.length} priority plants.`);

  // 4. Verify EVERY curated featured plant has a working, species-accurate image
  const featuredAfter = await db.select().from(plants).where(eq(plants.isFeatured, true));
  console.log(`Final is_featured count: ${featuredAfter.length}`);
  for (const f of featuredAfter) {
    if (!f.imageUrl) {
      console.log('FEATURED MISSING IMG:', f.slug, f.scientificName);
    } else if (!f.imageUrl.startsWith('/src/')) {
      try {
        const res = await fetch(f.imageUrl, {
          method: 'HEAD',
          redirect: 'follow',
          signal: AbortSignal.timeout(6000),
          headers: { 'User-Agent': '3VorBotanicaAI/1.0 (https://3vorbotanica.example)' },
        });
        if (!res.ok) {
          console.log('FEATURED HTTP FAIL:', res.status, f.slug, f.imageUrl);
        }
      } catch (err) {
        console.log('FEATURED ERR:', f.slug, f.imageUrl, err);
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  // 5. Clean species_cache URLs too
  const cacheRows = await db.select().from(speciesCache);
  for (const c of cacheRows) {
    const filtered = (c.imageUrls || []).filter((u) => isUrlValidForSpecies(u, c.scientificName));
    if (filtered.length !== (c.imageUrls || []).length) {
      await db
        .update(speciesCache)
        .set({ imageUrls: filtered })
        .where(eq(speciesCache.id, c.id));
    }
  }

  // 6. Sync verifiedCatalog.json so seed state matches clean DB
  if (fs.existsSync(catalogPath)) {
    const dbBySlug = new Map((await db.select().from(plants)).map((r) => [r.slug, r]));
    const parsed = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as Array<Record<string, unknown>>;
    const updatedCatalog = parsed.map((entry) => {
      const dbRow = dbBySlug.get(String(entry.slug || ''));
      if (!dbRow) return entry;
      return {
        ...entry,
        imageUrl: dbRow.imageUrl,
        galleryUrls: dbRow.galleryUrls,
        isFeatured: dbRow.isFeatured,
      };
    });
    fs.writeFileSync(catalogPath, JSON.stringify(updatedCatalog, null, 2));
    console.log('Synced verifiedCatalog.json with cleaned DB images and featured flags.');
  }

  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
