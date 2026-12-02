import { extractAdminPassword, json, readCatalog } from '../_store.js';
import { performDeleteProduct } from '../catalog.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return json(res, 200, { ok: true });

  const id = String(req.query?.id || '').trim();
  if (!id) return json(res, 400, { ok: false, error: 'Product ID is required.' });

  try {
    if (req.method === 'GET') {
      const catalog = await readCatalog();
      const match = catalog.products.find(
        (p) =>
          String(p.available || 'YES').toUpperCase() !== 'NO' &&
          (p.id === id || (p.sku && p.sku.toLowerCase() === id.toLowerCase()))
      );
      if (!match) {
        return json(res, 404, { ok: false, error: 'Product not found or no longer available.' });
      }
      return json(res, 200, {
        ok: true,
        product: match,
        inventory: catalog.inventory?.[match.id] || { productId: match.id, sku: match.sku || '', stock: match.stock },
      });
    }

    if (req.method === 'DELETE') {
      const password = extractAdminPassword(req, req.body || {});
      const out = await performDeleteProduct(id, password);
      return json(res, out.status, out.body);
    }

    return json(res, 405, { ok: false, error: 'Method not allowed' });
  } catch (err) {
    return json(res, 500, { ok: false, error: err?.message || 'Product request failed.' });
  }
}
