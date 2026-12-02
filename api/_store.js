import { createHash } from 'crypto';
import { del, get, put } from '@vercel/blob';
import { CATALOG as SEED_CATALOG } from '../src/data/catalog.js';

export const CATALOG_PATH = 'catalog/products.json';
export const ORDERS_PATH = 'catalog/orders.json';

export function hashPassword(value) {
  return createHash('sha256').update(String(value || '')).digest('hex');
}

export function extractAdminPassword(req, body = {}) {
  const headerPw = req?.headers?.['x-admin-password'];
  const authHeader = String(req?.headers?.authorization || '');
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  return String(body?.password ?? headerPw ?? bearer ?? req?.query?.password ?? '');
}

export function publicProduct(product = {}) {
  const image = String(product.image_url || product.img || '').startsWith('data:')
    ? ''
    : String(product.image_url || product.img || '');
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
    image_url: image,
    img: image,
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

async function readBlobJson(pathname) {
  // useCache: false bypasses Vercel Blob CDN edge cache and reads from origin storage.
  const result = await get(pathname, { access: 'public', useCache: false });
  if (!result?.stream) return { data: null, etag: undefined };
  const text = await new Response(result.stream).text();
  try {
    return { data: JSON.parse(text), etag: result.blob?.etag };
  } catch {
    return { data: null, etag: result.blob?.etag };
  }
}

export async function readCatalog() {
  const { data, etag } = await readBlobJson(CATALOG_PATH);
  if (!data) {
    const products = SEED_CATALOG.map(publicProduct);
    return {
      products,
      inventory: buildInventory(products),
      passwordHash: '',
      seeded: false,
      etag,
      version: 0,
      updatedAt: '',
    };
  }
  const seeded = data.seeded === true;
  const rawProducts = Array.isArray(data.products) ? data.products : [];
  const products = seeded
    ? rawProducts.map(publicProduct).filter((p) => p.id && p.name)
    : mergeSeedWithExisting(rawProducts);
  return {
    products,
    inventory: buildInventory(products),
    passwordHash: String(data.passwordHash || ''),
    seeded,
    etag,
    version: Number(data.version || 0),
    updatedAt: String(data.updatedAt || ''),
  };
}

export async function writeCatalog(catalog, { expectedEtag } = {}) {
  const products = (catalog.products || []).map(publicProduct).filter((p) => p.id && p.name);
  const inventory = buildInventory(products);
  const now = new Date().toISOString();
  const version = Date.now();
  const payload = {
    seeded: true,
    products,
    inventory,
    passwordHash: String(catalog.passwordHash || ''),
    version,
    updatedAt: now,
  };
  const putOpts = {
    access: 'public',
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 60,
    contentType: 'application/json',
  };
  if (expectedEtag) putOpts.ifMatch = expectedEtag;
  const blob = await put(CATALOG_PATH, JSON.stringify(payload), putOpts);
  return { ...payload, etag: blob.etag, url: blob.url };
}

/**
 * Optimistic concurrency transaction over catalog/products.json with ETag CAS retry.
 */
export async function mutateCatalog(mutator, maxRetries = 3) {
  let attempt = 0;
  while (attempt < maxRetries) {
    attempt += 1;
    const current = await readCatalog();
    const outcome = await mutator(current);
    if (outcome?.abort) return outcome;
    try {
      const saved = await writeCatalog(outcome.nextCatalog, { expectedEtag: current.etag });
      return { ...outcome, saved };
    } catch (err) {
      const isConflict = err?.name === 'BlobPreconditionFailedError' || /412|precondition/i.test(String(err?.message || ''));
      if (!isConflict || attempt >= maxRetries) throw err;
    }
  }
  throw new Error('Could not complete catalog update due to concurrent edits.');
}

export async function readOrders() {
  const { data, etag } = await readBlobJson(ORDERS_PATH);
  if (!data || !Array.isArray(data.orders)) {
    return { orders: [], etag, updatedAt: '' };
  }
  return {
    orders: data.orders,
    etag,
    updatedAt: String(data.updatedAt || ''),
  };
}

export async function writeOrders(orders, { expectedEtag } = {}) {
  const payload = {
    orders: Array.isArray(orders) ? orders : [],
    updatedAt: new Date().toISOString(),
  };
  const putOpts = {
    access: 'public',
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 60,
    contentType: 'application/json',
  };
  if (expectedEtag) putOpts.ifMatch = expectedEtag;
  const blob = await put(ORDERS_PATH, JSON.stringify(payload), putOpts);
  return { ...payload, etag: blob.etag, url: blob.url };
}

export async function mutateOrders(mutator, maxRetries = 3) {
  let attempt = 0;
  while (attempt < maxRetries) {
    attempt += 1;
    const current = await readOrders();
    const outcome = await mutator(current);
    if (outcome?.abort) return outcome;
    try {
      const saved = await writeOrders(outcome.nextOrders, { expectedEtag: current.etag });
      return { ...outcome, saved };
    } catch (err) {
      const isConflict = err?.name === 'BlobPreconditionFailedError' || /412|precondition/i.test(String(err?.message || ''));
      if (!isConflict || attempt >= maxRetries) throw err;
    }
  }
  throw new Error('Could not complete orders update due to concurrent edits.');
}

function isStoreUploadedPhotoUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(String(url));
    return parsed.hostname.endsWith('.blob.vercel-storage.com') && parsed.pathname.startsWith('/photos/');
  } catch {
    return false;
  }
}

export async function cleanupUnusedBlobImage(imageUrl, remainingProducts = []) {
  if (!isStoreUploadedPhotoUrl(imageUrl)) return false;
  const usedByProduct = (remainingProducts || []).some(
    (p) => p.image_url === imageUrl || p.img === imageUrl
  );
  if (usedByProduct) return false;

  const { orders } = await readOrders();
  const usedByOrder = (orders || []).some((order) =>
    (order.items || []).some((item) => item.image_url === imageUrl || item.img === imageUrl)
  );
  if (usedByOrder) return false;

  try {
    await del(imageUrl);
    return true;
  } catch {
    return false;
  }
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
