import { createHash } from 'crypto';
import { del, get, list, put } from '@vercel/blob';
import { CATALOG as SEED_CATALOG } from '../src/data/catalog.js';
import { CATEGORIES as DEFAULT_CATEGORIES } from '../src/data/brand.js';

export const CATALOG_PATH = 'catalog/products.json';
export const ORDERS_PATH = 'catalog/orders.json';
export const CATALOG_PREFIX = 'catalog/state/products-';
export const ORDERS_PREFIX = 'catalog/state/orders-';

export function hashPassword(value) {
  return createHash('sha256').update(String(value || '')).digest('hex');
}

export function extractAdminPassword(req, body = {}) {
  const headerPw = req?.headers?.['x-admin-password'];
  const authHeader = String(req?.headers?.authorization || '');
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  return String(body?.password ?? headerPw ?? bearer ?? req?.query?.password ?? '');
}

function parseRawImages(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function normalizeImageList(product = {}) {
  const candidates = [
    ...parseRawImages(product.images),
    product.image_url,
    product.img,
  ];
  const seen = new Set();
  const out = [];
  for (const item of candidates) {
    const clean = String(item || '').trim();
    if (!clean || clean.startsWith('data:') || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function publicProduct(product = {}) {
  const hasExplicitImages = Array.isArray(product.images) && product.images.length > 0;
  const primaryCandidate = String(product.image_url || product.img || '').trim();
  let images = normalizeImageList(product);
  // If caller did not pass explicit images[], keep primaryCandidate first if present.
  if (!hasExplicitImages && primaryCandidate && !primaryCandidate.startsWith('data:')) {
    images = [primaryCandidate, ...images.filter((u) => u !== primaryCandidate)];
  }
  const primary = images[0] || (primaryCandidate.startsWith('data:') ? '' : primaryCandidate);
  const price = product.price == null || product.price === '' ? 0 : Number(product.price);
  const stock = product.stock == null || product.stock === '' ? 1 : Number(product.stock);
  return {
    id: String(product.id || '').trim(),
    sku: String(product.sku || '').trim(),
    name: String(product.name || '').trim(),
    category: String(product.category || product.cat || 'sarees').trim() || 'sarees',
    price: Number.isFinite(price) && price >= 0 ? price : 0,
    stock: Number.isFinite(stock) && stock >= 0 ? stock : 0,
    badge: String(product.badge || ''),
    fabric: String(product.fabric || ''),
    description: String(product.description || product.desc || ''),
    image_url: primary,
    img: primary,
    images,
    available: String(product.available || 'YES').toUpperCase() === 'NO' ? 'NO' : 'YES',
    isTest: Boolean(product.isTest),
    updatedAt: String(product.updatedAt || new Date().toISOString()),
  };
}

function buildInventory(products) {
  const inventory = {};
  for (const p of products) {
    if (!p.id) continue;
    inventory[p.id] = {
      productId: p.id,
      sku: p.sku || '',
      stock: Number(p.stock ?? 0),
      updatedAt: p.updatedAt || new Date().toISOString(),
    };
  }
  return inventory;
}

function mergeSeedWithExisting(existingProducts) {
  const existing = (existingProducts || []).map(publicProduct).filter((p) => p.id && p.name);
  const existingIds = new Set(existing.map((p) => p.id));
  const seedRemaining = SEED_CATALOG.map(publicProduct).filter((p) => !existingIds.has(p.id));
  return [...existing, ...seedRemaining];
}

export function passwordOk(password, catalog) {
  const incoming = String(password || '');
  if (!incoming) return false;
  const incomingHash = hashPassword(incoming);
  if (catalog?.passwordHash) return incomingHash === catalog.passwordHash;
  return incoming === '1234' || incomingHash === hashPassword('1234');
}

async function readVersionedJson(prefix, legacyPath) {
  const listed = await list({ prefix, limit: 50 });
  const sorted = [...(listed?.blobs || [])].sort((a, b) => b.pathname.localeCompare(a.pathname));
  for (const item of sorted) {
    try {
      const res = await fetch(item.url, { cache: 'no-store' });
      if (res.ok) {
        return { data: await res.json(), blob: item, allBlobs: sorted };
      }
    } catch {
      /* try next blob if concurrently deleted */
    }
  }
  const legacy = await get(legacyPath, { access: 'public', useCache: false });
  if (!legacy?.stream) return { data: null, blob: null, allBlobs: [] };
  const text = await new Response(legacy.stream).text();
  try {
    return { data: JSON.parse(text), blob: legacy.blob, allBlobs: [] };
  } catch {
    return { data: null, blob: legacy.blob, allBlobs: [] };
  }
}

async function writeVersionedJson(prefix, legacyPath, payload, previousBlobs = []) {
  const versionKey = String(payload.version || Date.now()).padStart(15, '0');
  const pathname = `${prefix}${versionKey}.json`;
  const body = JSON.stringify(payload);
  // Write a brand-new immutable pathname so CDN edge caches never serve stale versions.
  const blob = await put(pathname, body, {
    access: 'public',
    addRandomSuffix: true,
    contentType: 'application/json',
  });

  // Also keep legacy fixed pathname synced for compatibility/inspection.
  await put(legacyPath, body, {
    access: 'public',
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 60,
    contentType: 'application/json',
  }).catch(() => {});

  // Delete older versioned state blobs after the new snapshot is committed.
  const staleUrls = (previousBlobs || [])
    .filter((b) => b?.url && b.url !== blob.url && b.pathname <= pathname)
    .map((b) => b.url);
  if (staleUrls.length) {
    await del(staleUrls).catch(() => {});
  }
  return blob;
}

function isLegacyDemoUrl(url) {
  return /images\.unsplash\.com/i.test(String(url || ''));
}

export function normalizeCategory(raw = {}, fallback = {}) {
  const slug = String(raw.slug || raw.id || fallback.slug || fallback.id || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const rawImg = String(raw.image_url || '').trim();
  const cleanImg = rawImg.startsWith('data:') || isLegacyDemoUrl(rawImg) ? '' : rawImg;
  const mode = raw.mode === 'manual' || raw.mode === 'auto'
    ? raw.mode
    : (cleanImg ? 'manual' : (fallback.mode || 'auto'));
  return {
    id: String(raw.id || fallback.id || slug),
    slug: slug || String(fallback.slug || fallback.id || 'sarees'),
    title: String(raw.title || fallback.title || slug).trim(),
    short: String(raw.short || fallback.short || raw.title || fallback.title || slug).trim(),
    cta: String(raw.cta || fallback.cta || 'SHOP →').trim(),
    mode,
    image_url: cleanImg,
    updatedAt: String(raw.updatedAt || fallback.updatedAt || ''),
  };
}

export function normalizeCategories(rawList) {
  const byKey = new Map();
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      if (!item) continue;
      const key = String(item.slug || item.id || '').toLowerCase();
      if (key) byKey.set(key, item);
    }
  }
  const merged = DEFAULT_CATEGORIES.map((def) => {
    const saved = byKey.get(def.slug) || byKey.get(def.id);
    if (saved) {
      byKey.delete(def.slug);
      byKey.delete(def.id);
    }
    return normalizeCategory(saved || def, def);
  });
  for (const extra of byKey.values()) {
    const norm = normalizeCategory(extra);
    if (norm.slug && norm.title) merged.push(norm);
  }
  return merged;
}

export async function readCatalog() {
  const { data, allBlobs } = await readVersionedJson(CATALOG_PREFIX, CATALOG_PATH);
  if (!data) {
    const products = SEED_CATALOG.map(publicProduct);
    return {
      products,
      categories: normalizeCategories([]),
      inventory: buildInventory(products),
      passwordHash: '',
      seeded: false,
      version: 0,
      updatedAt: '',
      _blobs: allBlobs,
    };
  }
  const seeded = data.seeded === true;
  const rawProducts = Array.isArray(data.products) ? data.products : [];
  const products = seeded
    ? rawProducts.map(publicProduct).filter((p) => p.id && p.name)
    : mergeSeedWithExisting(rawProducts);
  const categories = normalizeCategories(data.categories);
  return {
    products,
    categories,
    inventory: buildInventory(products),
    passwordHash: String(data.passwordHash || ''),
    seeded,
    version: Number(data.version || 0),
    updatedAt: String(data.updatedAt || ''),
    _blobs: allBlobs,
  };
}

export async function writeCatalog(catalog) {
  const products = (catalog.products || []).map(publicProduct).filter((p) => p.id && p.name);
  const categories = normalizeCategories(catalog.categories);
  const inventory = buildInventory(products);
  const now = new Date().toISOString();
  const version = Math.max(Date.now(), Number(catalog.version || 0) + 1);
  const payload = {
    seeded: true,
    products,
    categories,
    inventory,
    passwordHash: String(catalog.passwordHash || ''),
    version,
    updatedAt: now,
  };
  const blob = await writeVersionedJson(CATALOG_PREFIX, CATALOG_PATH, payload, catalog._blobs);
  return { ...payload, url: blob.url };
}

export async function mutateCatalog(mutator) {
  const current = await readCatalog();
  const outcome = await mutator(current);
  if (outcome?.abort) return outcome;
  const saved = await writeCatalog({
    ...outcome.nextCatalog,
    version: current.version,
    _blobs: current._blobs,
  });
  return { ...outcome, saved };
}

export async function readOrders() {
  const { data, allBlobs } = await readVersionedJson(ORDERS_PREFIX, ORDERS_PATH);
  if (!data || !Array.isArray(data.orders)) {
    return { orders: [], version: 0, updatedAt: '', _blobs: allBlobs };
  }
  return {
    orders: data.orders,
    version: Number(data.version || 0),
    updatedAt: String(data.updatedAt || ''),
    _blobs: allBlobs,
  };
}

export async function writeOrders(orders, meta = {}) {
  const version = Math.max(Date.now(), Number(meta.version || 0) + 1);
  const payload = {
    orders: Array.isArray(orders) ? orders : [],
    version,
    updatedAt: new Date().toISOString(),
  };
  const blob = await writeVersionedJson(ORDERS_PREFIX, ORDERS_PATH, payload, meta._blobs);
  return { ...payload, url: blob.url };
}

export async function mutateOrders(mutator) {
  const current = await readOrders();
  const outcome = await mutator(current);
  if (outcome?.abort) return outcome;
  const saved = await writeOrders(outcome.nextOrders, {
    version: current.version,
    _blobs: current._blobs,
  });
  return { ...outcome, saved };
}

function isStoreUploadedPhotoUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(String(url));
    return parsed.hostname.endsWith('.blob.vercel-storage.com') &&
      (parsed.pathname.startsWith('/photos/') || parsed.pathname.startsWith('/categories/'));
  } catch {
    return false;
  }
}

export async function cleanupUnusedBlobImages(imageUrls = [], remainingProducts = [], remainingCategories = []) {
  const candidates = [...new Set((Array.isArray(imageUrls) ? imageUrls : [imageUrls]).filter(isStoreUploadedPhotoUrl))];
  if (!candidates.length) return 0;

  const activeUrls = new Set();
  for (const p of remainingProducts || []) {
    for (const u of normalizeImageList(p)) activeUrls.add(u);
  }
  for (const c of remainingCategories || []) {
    if (c?.image_url) activeUrls.add(String(c.image_url).trim());
  }

  const { orders } = await readOrders();
  for (const order of orders || []) {
    for (const item of order.items || []) {
      for (const u of normalizeImageList(item)) activeUrls.add(u);
    }
  }

  const toDelete = candidates.filter((url) => !activeUrls.has(url));
  if (!toDelete.length) return 0;
  try {
    await del(toDelete);
    return toDelete.length;
  } catch {
    return 0;
  }
}

export async function cleanupUnusedBlobImage(imageUrl, remainingProducts = [], remainingCategories = []) {
  const deletedCount = await cleanupUnusedBlobImages([imageUrl], remainingProducts, remainingCategories);
  return deletedCount > 0;
}

export function json(res, status, body) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.setHeader('Vercel-CDN-Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Admin-Password');
  return res.status(status).json(body);
}
