import {
  cleanupUnusedBlobImages,
  extractAdminPassword,
  hashPassword,
  json,
  mutateCatalog,
  normalizeCategories,
  normalizeCategory,
  normalizeImageList,
  passwordOk,
  publicProduct,
  readCatalog,
} from './_store.js';

export const config = {
  api: { bodyParser: { sizeLimit: '4mb' } },
};

function activeOnly(products = []) {
  return products.filter((p) => String(p.available || 'YES').toUpperCase() !== 'NO');
}

export async function performDeleteProduct(id, password) {
  const cleanId = String(id || '').trim();
  if (!cleanId) {
    return { status: 400, body: { ok: false, error: 'Product ID is required.' } };
  }

  let deletedProduct = null;
  const result = await mutateCatalog((current) => {
    if (!passwordOk(password, current)) {
      return { abort: true, status: 401, body: { ok: false, error: 'Unauthorized' } };
    }
    const idx = current.products.findIndex((p) => p.id === cleanId);
    if (idx < 0) {
      return { abort: true, status: 404, body: { ok: false, error: 'Product not found.' } };
    }
    deletedProduct = current.products[idx];
    const remaining = current.products.filter((p) => p.id !== cleanId);
    return {
      nextCatalog: {
        ...current,
        products: remaining,
      },
    };
  });

  if (result.abort) {
    return { status: result.status, body: result.body };
  }

  const savedProducts = activeOnly(result.saved.products);
  const deletedUrls = normalizeImageList(deletedProduct);
  const cleanedCount = await cleanupUnusedBlobImages(deletedUrls, result.saved.products, result.saved.categories);

  return {
    status: 200,
    body: {
      ok: true,
      deletedId: cleanId,
      imageCleanedUp: cleanedCount > 0,
      cleanedImagesCount: cleanedCount,
      products: savedProducts,
      categories: result.saved.categories,
      inventory: result.saved.inventory,
      version: result.saved.version,
      updatedAt: result.saved.updatedAt,
    },
  };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return json(res, 200, { ok: true });

  try {
    if (req.method === 'GET') {
      const catalog = await readCatalog();
      const active = activeOnly(catalog.products);
      const lookupId = String(req.query?.id || '').trim();
      const lookupSku = String(req.query?.sku || '').trim();

      if (lookupId || lookupSku) {
        const match = active.find(
          (p) =>
            (lookupId && p.id === lookupId) ||
            (lookupSku && p.sku && p.sku.toLowerCase() === lookupSku.toLowerCase())
        );
        if (!match) {
          return json(res, 404, { ok: false, error: 'Product not found or no longer available.' });
        }
        return json(res, 200, {
          ok: true,
          product: match,
          inventory: catalog.inventory?.[match.id] || { productId: match.id, sku: match.sku || '', stock: match.stock },
          version: catalog.version,
          updatedAt: catalog.updatedAt,
        });
      }

      return json(res, 200, {
        ok: true,
        products: active,
        categories: catalog.categories,
        inventory: catalog.inventory,
        version: catalog.version,
        updatedAt: catalog.updatedAt,
      });
    }

    const body = req.body || {};
    const password = extractAdminPassword(req, body);

    if (req.method === 'DELETE') {
      const targetId = req.query?.id || body.id;
      const out = await performDeleteProduct(targetId, password);
      return json(res, out.status, out.body);
    }

    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Method not allowed' });

    const action = String(body.action || 'upsert').toLowerCase();

    if (action === 'login') {
      const catalog = await readCatalog();
      if (!passwordOk(password, catalog)) {
        return json(res, 401, { ok: false, error: 'Incorrect password.' });
      }
      return json(res, 200, { ok: true });
    }

    if (action === 'password') {
      const next = String(body.newPassword || '');
      if (next.length < 4) return json(res, 400, { ok: false, error: 'Use at least 4 characters.' });
      const result = await mutateCatalog((current) => {
        if (!passwordOk(password, current)) {
          return { abort: true, status: 401, body: { ok: false, error: 'Unauthorized' } };
        }
        return { nextCatalog: { ...current, passwordHash: hashPassword(next) } };
      });
      if (result.abort) return json(res, result.status, result.body);
      return json(res, 200, { ok: true, products: activeOnly(result.saved.products), categories: result.saved.categories });
    }

    if (action === 'category' || action === 'categories') {
      let replacedImages = [];
      let savedCategory = null;
      const result = await mutateCatalog((current) => {
        if (!passwordOk(password, current)) {
          return { abort: true, status: 401, body: { ok: false, error: 'Unauthorized' } };
        }
        if (action === 'categories' && Array.isArray(body.categories)) {
          const nextCategories = normalizeCategories(body.categories);
          const nextUrls = new Set(nextCategories.map((c) => c.image_url).filter(Boolean));
          replacedImages = (current.categories || [])
            .map((c) => c.image_url)
            .filter((u) => u && !nextUrls.has(u));
          return { nextCatalog: { ...current, categories: nextCategories } };
        }
        const incomingCat = body.category || body;
        const targetSlug = String(incomingCat?.slug || incomingCat?.id || '').toLowerCase();
        if (!targetSlug && !String(incomingCat?.title || '').trim()) {
          return { abort: true, status: 400, body: { ok: false, error: 'Category identifier or title is required.' } };
        }
        const list = [...(current.categories || [])];
        const idx = list.findIndex((c) => c.slug === targetSlug || c.id === targetSlug);
        const existing = idx >= 0 ? list[idx] : {};
        const updated = normalizeCategory(
          { ...existing, ...incomingCat, updatedAt: new Date().toISOString() },
          existing
        );
        if (existing.image_url && existing.image_url !== updated.image_url) {
          replacedImages.push(existing.image_url);
        }
        if (idx >= 0) list[idx] = updated;
        else list.push(updated);
        savedCategory = updated;
        return { nextCatalog: { ...current, categories: list } };
      });

      if (result.abort) return json(res, result.status, result.body);
      if (replacedImages.length) {
        await cleanupUnusedBlobImages(replacedImages, result.saved.products, result.saved.categories);
      }
      return json(res, 200, {
        ok: true,
        categories: result.saved.categories,
        category: savedCategory,
        products: activeOnly(result.saved.products),
        version: result.saved.version,
        updatedAt: result.saved.updatedAt,
      });
    }

    if (action === 'delete') {
      const targetId = body.id || req.query?.id;
      const out = await performDeleteProduct(targetId, password);
      return json(res, out.status, out.body);
    }

    const incoming = publicProduct(body.product || body);
    if (!incoming.id || !incoming.name) {
      return json(res, 400, { ok: false, error: 'Item name is required.' });
    }

    let removedImages = [];
    const result = await mutateCatalog((current) => {
      if (!passwordOk(password, current)) {
        return { abort: true, status: 401, body: { ok: false, error: 'Unauthorized' } };
      }

      const existingIdx = current.products.findIndex((p) => p.id === incoming.id);
      const duplicateName = current.products.find(
        (p) => p.id !== incoming.id && p.name.toLowerCase() === incoming.name.toLowerCase()
      );
      if (duplicateName) {
        return { abort: true, status: 409, body: { ok: false, error: 'A product with this name already exists.' } };
      }
      if (incoming.sku) {
        const duplicateSku = current.products.find(
          (p) => p.id !== incoming.id && p.sku && p.sku.toLowerCase() === incoming.sku.toLowerCase()
        );
        if (duplicateSku) {
          return { abort: true, status: 409, body: { ok: false, error: 'A product with this SKU already exists.' } };
        }
      }

      const products = [...current.products];
      const stamped = { ...incoming, available: 'YES', updatedAt: new Date().toISOString() };
      if (existingIdx >= 0) {
        const previousImages = normalizeImageList(products[existingIdx]);
        const nextSet = new Set(stamped.images || []);
        removedImages = previousImages.filter((u) => !nextSet.has(u));
        products[existingIdx] = { ...products[existingIdx], ...stamped, id: products[existingIdx].id };
      } else {
        products.unshift(stamped);
      }

      return { nextCatalog: { ...current, products }, savedProduct: stamped };
    });

    if (result.abort) return json(res, result.status, result.body);

    if (removedImages.length) {
      await cleanupUnusedBlobImages(removedImages, result.saved.products, result.saved.categories);
    }

    return json(res, 200, {
      ok: true,
      products: activeOnly(result.saved.products),
      categories: result.saved.categories,
      inventory: result.saved.inventory,
      product: result.savedProduct,
      version: result.saved.version,
      updatedAt: result.saved.updatedAt,
    });
  } catch (err) {
    return json(res, 500, { ok: false, error: err?.message || 'Could not save the live catalogue.' });
  }
}
