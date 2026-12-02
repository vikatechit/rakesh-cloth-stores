import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

const blobs = new Map();
const originalFetch = globalThis.fetch;

globalThis.fetch = async (url, opts) => {
  const s = String(url);
  if (s.startsWith('https://test.public.blob.vercel-storage.com/')) {
    const pathname = s.replace('https://test.public.blob.vercel-storage.com/', '');
    const entry = blobs.get(pathname);
    if (!entry) return new Response('Not found', { status: 404 });
    return new Response(entry.body, { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return originalFetch(url, opts);
};

mock.module('@vercel/blob', {
  exports: {
    async list({ prefix = '' } = {}) {
      const matched = [];
      for (const [pathname, entry] of blobs.entries()) {
        if (pathname.startsWith(prefix)) {
          matched.push({
            pathname,
            url: `https://test.public.blob.vercel-storage.com/${pathname}`,
            etag: entry.etag,
            size: entry.body.length,
          });
        }
      }
      return { blobs: matched };
    },
    async get(pathname) {
      const entry = blobs.get(pathname);
      if (!entry) return null;
      return {
        statusCode: 200,
        blob: { etag: entry.etag, url: `https://test.public.blob.vercel-storage.com/${pathname}` },
        stream: new Response(entry.body).body,
      };
    },
    async put(pathname, body, opts = {}) {
      const finalPath = opts.addRandomSuffix
        ? pathname.replace(/(\.[^.]+)?$/, `-${Math.random().toString(36).slice(2, 8)}$1`)
        : pathname;
      const etag = `"etag-${Date.now()}-${Math.random()}"`;
      const text = typeof body === 'string' ? body : Buffer.from(body).toString('utf8');
      blobs.set(finalPath, { body: text, etag });
      return {
        pathname: finalPath,
        url: `https://test.public.blob.vercel-storage.com/${finalPath}`,
        etag,
      };
    },
    async del(urlOrPath) {
      const items = Array.isArray(urlOrPath) ? urlOrPath : [urlOrPath];
      for (const item of items) {
        const pathname = String(item).replace(/^https?:\/\/[^/]+\//, '');
        blobs.delete(pathname);
      }
    },
  },
});

const { default: catalogHandler } = await import('../api/catalog.js');
const { default: productByIdHandler } = await import('../api/products/[id].js');
const { default: ordersHandler } = await import('../api/orders.js');

function mockRes() {
  const headers = {};
  let statusCode = 200;
  let jsonBody = null;
  return {
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    status(code) { statusCode = code; return this; },
    json(body) { jsonBody = body; return this; },
    get result() { return { statusCode, headers, body: jsonBody }; },
  };
}

describe('Catalog & Permanent Deletion API', () => {
  it('seeds initial products, rejects unauthenticated delete, creates & permanently deletes test product while preserving historical orders', async () => {
    blobs.clear();

    const getRes = mockRes();
    await catalogHandler({ method: 'GET', query: {}, headers: {} }, getRes);
    assert.equal(getRes.result.statusCode, 200);
    assert.equal(getRes.result.body.ok, true);
    assert.ok(getRes.result.body.products.length >= 12);
    assert.match(getRes.result.headers['cache-control'], /no-store/);

    const unauthRes = mockRes();
    await catalogHandler(
      { method: 'DELETE', query: { id: 'RKS-001' }, headers: { 'x-admin-password': 'wrong' }, body: {} },
      unauthRes
    );
    assert.equal(unauthRes.result.statusCode, 401);

    blobs.set('photos/delete-test-photo.jpg', { body: 'fakejpg', etag: '"p1"' });
    const createRes = mockRes();
    await catalogHandler(
      {
        method: 'POST',
        query: {},
        headers: {},
        body: {
          password: '1234',
          action: 'upsert',
          product: {
            id: 'RKS-TEST-999',
            sku: 'DELETE-TEST-001',
            name: 'DELETE TEST PRODUCT',
            category: 'Test Products',
            price: 999,
            stock: 5,
            description: 'Temporary test product',
            image_url: 'https://test.public.blob.vercel-storage.com/photos/delete-test-photo.jpg',
            isTest: true,
          },
        },
      },
      createRes
    );
    assert.equal(createRes.result.statusCode, 200);
    assert.equal(createRes.result.body.ok, true);
    assert.equal(createRes.result.body.product.sku, 'DELETE-TEST-001');

    const lookupRes = mockRes();
    await productByIdHandler({ method: 'GET', query: { id: 'RKS-TEST-999' }, headers: {} }, lookupRes);
    assert.equal(lookupRes.result.statusCode, 200);
    assert.equal(lookupRes.result.body.product.stock, 5);

    const orderRes = mockRes();
    await ordersHandler(
      {
        method: 'POST',
        query: {},
        headers: {},
        body: {
          id: 'ORD-HIST-1',
          customer: { name: 'Lakshmi', phone: '9876543210', address: 'Vizag' },
          items: [{ id: 'RKS-001', qty: 1 }],
        },
      },
      orderRes
    );
    assert.equal(orderRes.result.statusCode, 201);
    assert.equal(orderRes.result.body.order.items[0].name, 'Royal Wine Silk Saree');

    const delRes = mockRes();
    await catalogHandler(
      { method: 'DELETE', query: { id: 'RKS-TEST-999' }, headers: { 'x-admin-password': '1234' }, body: {} },
      delRes
    );
    assert.equal(delRes.result.statusCode, 200);
    assert.equal(delRes.result.body.ok, true);
    assert.equal(delRes.result.body.imageCleanedUp, true);
    assert.equal(blobs.has('photos/delete-test-photo.jpg'), false);

    const stored = JSON.parse(blobs.get('catalog/products.json').body);
    assert.equal(stored.products.some((p) => p.id === 'RKS-TEST-999'), false);
    assert.equal(Boolean(stored.inventory['RKS-TEST-999']), false);

    const afterLookupRes = mockRes();
    await productByIdHandler({ method: 'GET', query: { id: 'RKS-TEST-999' }, headers: {} }, afterLookupRes);
    assert.equal(afterLookupRes.result.statusCode, 404);

    const buyDeletedRes = mockRes();
    await ordersHandler(
      {
        method: 'POST',
        query: {},
        headers: {},
        body: {
          customer: { name: 'Buyer', phone: '9876543210', address: 'Vizag' },
          items: [{ id: 'RKS-TEST-999', qty: 1 }],
        },
      },
      buyDeletedRes
    );
    assert.equal(buyDeletedRes.result.statusCode, 409);

    const delAgainRes = mockRes();
    await catalogHandler(
      { method: 'DELETE', query: { id: 'RKS-TEST-999' }, headers: { 'x-admin-password': '1234' }, body: {} },
      delAgainRes
    );
    assert.equal(delAgainRes.result.statusCode, 404);

    const ordersListRes = mockRes();
    await ordersHandler({ method: 'GET', query: {}, headers: { 'x-admin-password': '1234' } }, ordersListRes);
    assert.equal(ordersListRes.result.statusCode, 200);
    assert.equal(ordersListRes.result.body.orders.length, 1);
    assert.equal(ordersListRes.result.body.orders[0].items[0].name, 'Royal Wine Silk Saree');
  });

  it('preserves associated photo blob if still referenced by another product or historical order', async () => {
    blobs.clear();
    blobs.set('photos/shared.jpg', { body: 'imgdata', etag: '"s1"' });

    const p1 = {
      id: 'RKS-SHARED-1',
      name: 'Shared Photo Piece 1',
      category: 'sarees',
      price: 1500,
      stock: 2,
      image_url: 'https://test.public.blob.vercel-storage.com/photos/shared.jpg',
    };
    await catalogHandler(
      { method: 'POST', query: {}, headers: {}, body: { password: '1234', action: 'upsert', product: p1 } },
      mockRes()
    );

    await ordersHandler(
      {
        method: 'POST',
        query: {},
        headers: {},
        body: {
          id: 'ORD-SHARED-1',
          customer: { name: 'Customer', phone: '9876543210', address: 'Vizag' },
          items: [{ id: 'RKS-SHARED-1', qty: 1 }],
        },
      },
      mockRes()
    );

    const delRes = mockRes();
    await catalogHandler(
      { method: 'DELETE', query: { id: 'RKS-SHARED-1' }, headers: { 'x-admin-password': '1234' }, body: {} },
      delRes
    );
    assert.equal(delRes.result.statusCode, 200);
    assert.equal(delRes.result.body.imageCleanedUp, false);
    assert.equal(blobs.has('photos/shared.jpg'), true);
  });

  it('supports multiple product images, preserves order, removes single image safely, and remains backward-compatible with single-image products', async () => {
    blobs.clear();
    const imgs = [1, 2, 3, 4, 5].map((n) => {
      const path = `photos/saree-${n}.jpg`;
      blobs.set(path, { body: `img${n}`, etag: `"e${n}"` });
      return `https://test.public.blob.vercel-storage.com/${path}`;
    });

    // 1. Legacy single-image product without images[] still normalizes images: [image_url]
    const singleRes = mockRes();
    await catalogHandler(
      {
        method: 'POST',
        query: {},
        headers: {},
        body: {
          password: '1234',
          action: 'upsert',
          product: {
            id: 'RKS-SINGLE-1',
            name: 'Legacy Single Image Saree',
            category: 'sarees',
            price: 1999,
            stock: 3,
            image_url: imgs[0],
          },
        },
      },
      singleRes
    );
    assert.equal(singleRes.result.statusCode, 200);
    assert.deepEqual(singleRes.result.body.product.images, [imgs[0]]);

    // 2. Create 5-image product
    const createRes = mockRes();
    await catalogHandler(
      {
        method: 'POST',
        query: {},
        headers: {},
        body: {
          password: '1234',
          action: 'upsert',
          product: {
            id: 'RKS-MULTI-1',
            name: 'Five View Banarasi Saree',
            category: 'sarees',
            price: 4999,
            stock: 4,
            images: imgs,
            image_url: imgs[0],
          },
        },
      },
      createRes
    );
    assert.equal(createRes.result.statusCode, 200);
    assert.deepEqual(createRes.result.body.product.images, imgs);
    assert.equal(createRes.result.body.product.image_url, imgs[0]);

    // 3. Reorder images (make #3 primary) and remove #5
    const reordered = [imgs[2], imgs[1], imgs[0], imgs[3]];
    const editRes = mockRes();
    await catalogHandler(
      {
        method: 'POST',
        query: {},
        headers: {},
        body: {
          password: '1234',
          action: 'upsert',
          product: {
            id: 'RKS-MULTI-1',
            name: 'Five View Banarasi Saree',
            category: 'sarees',
            price: 4999,
            stock: 4,
            images: reordered,
            image_url: reordered[0],
          },
        },
      },
      editRes
    );
    assert.equal(editRes.result.statusCode, 200);
    assert.deepEqual(editRes.result.body.product.images, reordered);
    assert.equal(editRes.result.body.product.image_url, imgs[2]);
    // Removed image #5 was unused and cleaned up, while #1 (still used by RKS-SINGLE-1) & #2-#4 stay intact
    assert.equal(blobs.has('photos/saree-5.jpg'), false);
    assert.equal(blobs.has('photos/saree-1.jpg'), true);
    assert.equal(blobs.has('photos/saree-3.jpg'), true);

    // 4. Delete RKS-MULTI-1 -> #2, #3, #4 cleaned up, #1 preserved for RKS-SINGLE-1
    const delMulti = mockRes();
    await catalogHandler(
      { method: 'DELETE', query: { id: 'RKS-MULTI-1' }, headers: { 'x-admin-password': '1234' }, body: {} },
      delMulti
    );
    assert.equal(delMulti.result.statusCode, 200);
    assert.equal(delMulti.result.body.cleanedImagesCount, 3);
    assert.equal(blobs.has('photos/saree-1.jpg'), true);
    assert.equal(blobs.has('photos/saree-2.jpg'), false);
    assert.equal(blobs.has('photos/saree-3.jpg'), false);
    assert.equal(blobs.has('photos/saree-4.jpg'), false);
  });

  it('manages dynamic category covers without demo URLs, persists manual/auto modes, and protects category-referenced blobs', async () => {
    blobs.clear();
    blobs.set('categories/custom-pattu.jpg', { body: 'catimg', etag: '"c1"' });
    blobs.set('photos/pattu-prod.jpg', { body: 'prodimg', etag: '"p1"' });
    const catUrl = 'https://test.public.blob.vercel-storage.com/categories/custom-pattu.jpg';
    const prodUrl = 'https://test.public.blob.vercel-storage.com/photos/pattu-prod.jpg';

    // 1. Initial GET returns all 5 default categories with mode: 'auto' and NO Unsplash URLs
    const getRes = mockRes();
    await catalogHandler({ method: 'GET', query: {}, headers: {} }, getRes);
    assert.equal(getRes.result.statusCode, 200);
    assert.equal(getRes.result.body.categories.length, 5);
    for (const c of getRes.result.body.categories) {
      assert.equal(c.mode, 'auto');
      assert.equal(/unsplash/i.test(c.image_url), false);
    }

    // 2. Unauthorized category save returns 401
    const unauthRes = mockRes();
    await catalogHandler(
      {
        method: 'POST',
        query: {},
        headers: {},
        body: { password: 'bad', action: 'category', category: { slug: 'pattu', mode: 'manual', image_url: catUrl } },
      },
      unauthRes
    );
    assert.equal(unauthRes.result.statusCode, 401);

    // 3. Save manual cover image for Pattu Sarees
    const saveCatRes = mockRes();
    await catalogHandler(
      {
        method: 'POST',
        query: {},
        headers: {},
        body: { password: '1234', action: 'category', category: { slug: 'pattu', mode: 'manual', image_url: catUrl } },
      },
      saveCatRes
    );
    assert.equal(saveCatRes.result.statusCode, 200);
    const pattu = saveCatRes.result.body.categories.find((c) => c.slug === 'pattu');
    assert.equal(pattu.mode, 'manual');
    assert.equal(pattu.image_url, catUrl);

    // 4. Choosing a product photo as category cover protects that photo even if the product is deleted
    await catalogHandler(
      {
        method: 'POST',
        query: {},
        headers: {},
        body: {
          password: '1234',
          action: 'upsert',
          product: { id: 'RKS-PATTU-1', name: 'Pattu Test', category: 'pattu', price: 7000, stock: 2, image_url: prodUrl },
        },
      },
      mockRes()
    );
    await catalogHandler(
      {
        method: 'POST',
        query: {},
        headers: {},
        body: { password: '1234', action: 'category', category: { slug: 'pattu', mode: 'manual', image_url: prodUrl } },
      },
      mockRes()
    );
    // Old custom-pattu.jpg was replaced and cleaned up
    assert.equal(blobs.has('categories/custom-pattu.jpg'), false);
    // Delete product RKS-PATTU-1 -> prodUrl is still used as category cover so blob must remain
    await catalogHandler(
      { method: 'DELETE', query: { id: 'RKS-PATTU-1' }, headers: { 'x-admin-password': '1234' }, body: {} },
      mockRes()
    );
    assert.equal(blobs.has('photos/pattu-prod.jpg'), true);

    // 5. Remove category image and switch back to auto -> prodUrl is now unused and cleaned up
    const clearCatRes = mockRes();
    await catalogHandler(
      {
        method: 'POST',
        query: {},
        headers: {},
        body: { password: '1234', action: 'category', category: { slug: 'pattu', mode: 'auto', image_url: '' } },
      },
      clearCatRes
    );
    assert.equal(clearCatRes.result.statusCode, 200);
    assert.equal(blobs.has('photos/pattu-prod.jpg'), false);
  });
});
