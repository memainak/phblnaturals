import { catalogue } from './catalogue.js';
import { all, closeDb, initDb, one, transaction } from './db.js';
import { getFlag, setFlag } from './settings.js';
import { slugify } from './util.js';

/**
 * Demo tags and concerns for the sample catalogue, so the home page sections
 * (best sellers, new arrivals, shop by concern, combos) have something to show
 * before the real catalogue is entered from the admin panel.
 */
const DEMO_META = {
  1: { concern: 'glow', tags: 'bestseller' },
  2: { concern: 'freshness', tags: 'new' },
  3: { concern: 'dry-skin', tags: '' },
  4: { concern: 'glow', tags: 'bestseller,new' },
  5: { concern: 'glow', tags: 'new' },
  6: { concern: 'oil-control', tags: '' },
  7: { concern: 'hair-strength', tags: 'bestseller' },
  8: { concern: 'hair-strength', tags: 'bestseller' },
  9: { concern: 'scalp', tags: 'new' },
  10: { concern: 'hair-strength', tags: '' },
  11: { concern: 'scalp', tags: '' },
  12: { concern: 'dry-skin', tags: 'bestseller' },
  13: { concern: 'freshness', tags: '' },
  14: { concern: 'dry-skin', tags: 'new' },
  15: { concern: 'dry-skin', tags: '' },
  16: { concern: '', tags: 'combo' }
};

/**
 * Inserts the demo catalogue exactly once, on a fresh database.
 *
 * Products are managed from the admin panel, so the seed must never touch the
 * table again: re-running it would overwrite edits and bring back products the
 * shop deleted. A flag in the settings table records that seeding happened,
 * which keeps the demo items from reappearing even if every product is deleted.
 */
export async function seedProducts({ log = false } = {}) {
  if (await getFlag('catalogue_seeded')) {
    await backfillDemoMeta();
    return { inserted: 0, skipped: true };
  }

  const { count } = await one('SELECT COUNT(*)::int AS count FROM products');
  if (count > 0) {
    // A database from before this rule existed: treat it as already seeded.
    await setFlag('catalogue_seeded', true);
    await backfillDemoMeta();
    return { inserted: 0, skipped: true };
  }

  const seen = new Set();
  await transaction(async client => {
    for (const [index, product] of catalogue.entries()) {
      // Two seed items share a name ("Herbal Hair Oil"); keep slugs unique.
      let slug = slugify(`${product.name}-${product.size}`);
      while (seen.has(slug)) slug = `${slug}-${product.id}`;
      seen.add(slug);

      const meta = DEMO_META[product.id] ?? { concern: '', tags: '' };

      await client.query(
        `INSERT INTO products (
           id, slug, name, category, price, old_price, badge, size, image,
           description, ingredients, benefits, usage_text, stock, active, sort_order,
           concern, tags
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,TRUE,$15,$16,$17)
         ON CONFLICT (id) DO NOTHING`,
        [
          product.id,
          slug,
          product.name,
          product.category,
          product.price,
          product.oldPrice ?? null,
          product.badge || '',
          product.size || '',
          product.image || '',
          product.desc || '',
          product.ingredients || '',
          product.benefits || '',
          product.usage || '',
          product.stock ?? 0,
          index,
          meta.concern,
          meta.tags
        ]
      );
    }
  });

  await setFlag('catalogue_seeded', true);
  await setFlag('demo_meta_backfilled', true);
  if (log) console.log(`[seed] demo catalogue: ${catalogue.length} products inserted.`);
  return { inserted: catalogue.length, skipped: false };
}

/**
 * One-time: databases seeded before tags and concerns existed get the demo
 * values, but only on demo products whose two fields are both still blank, so
 * nothing the shop has entered is overwritten.
 */
async function backfillDemoMeta() {
  if (await getFlag('demo_meta_backfilled')) return;

  await transaction(async client => {
    for (const [id, meta] of Object.entries(DEMO_META)) {
      await client.query(
        `UPDATE products SET concern = $1, tags = $2
         WHERE id = $3 AND concern = '' AND tags = ''`,
        [meta.concern, meta.tags, Number(id)]
      );
    }
  });
  await setFlag('demo_meta_backfilled', true);
}

const invokedDirectly =
  process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());

if (invokedDirectly) {
  await initDb();
  const result = await seedProducts({ log: true });
  if (result.skipped) console.log('[seed] skipped: the catalogue was already seeded.');
  const [{ count }] = await all('SELECT COUNT(*)::int AS count FROM products');
  console.log(`[seed] catalogue now holds ${count} products.`);
  await closeDb();
}
