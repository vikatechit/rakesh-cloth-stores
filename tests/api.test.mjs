import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

const blobs = new Map();

mock.module('@vercel/blob', {
  exports: {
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
      const existing = blobs.get(pathname);
      if (opts.ifMatch && existing && existing.etag !== opts.ifMatch) {
        const err = new Error('Precondition failed');
        err.name = 'BlobPreconditionFailedError';
        throw err;
      }
      const etag = `"etag-${Date.now()}-${Math.random()}"`;
      const text = typeof body === 'string' ? body : Buffer.from(body).toString('utf8');
      blobs.set(pathname, { body: text, etag });
      return {
        url: `https://test.public.blob.vercel-storage.com/${pathname}`,
        etag,
      };
    },
    async del(urlOrPath) {
      const pathname = String(urlOrPath).replace(/^https?:\/\/[^/]+\//, '');
      blobs.delete(pathname);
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

    // 1. Initial GET returns seeded catalog with no-store headers
    const getRes = mockRes();
    await catalogHandler({ method: 'GET', query: {}, headers: {} }, getRes);
    assert.equal(getRes.result.statusCode, 200);
    assert.equal(getRes.result.body.ok, true);
    assert.ok(getRes.result.body.products.length >= 12);
    assert.match(getRes.result.headers['cache-control'], /no-store/);

    // 2. Unauthorized delete returns 401
    const unauthRes = mockRes();
    await catalogHandler(
      { method: 'DELETE', query: { id: 'RKS-001' }, headers: { 'x-admin-password': 'wrong' }, body: {} },
      unauthRes
    );
    assert.equal(unauthRes.result.statusCode, 401);

    // 3. Create temporary test product + photo blob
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

    // 4. Single-product lookup returns 200 with stock 5
    const lookupRes = mockRes();
    await productByIdHandler({ method: 'GET', query: { id: 'RKS-TEST-999' }, headers: {} }, lookupRes);
    assert.equal(lookupRes.result.statusCode, 200);
    assert.equal(lookupRes.result.body.product.stock, 5);

    // 5. Place a historical order for a real product (RKS-001) BEFORE/AFTER deletion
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

    // 6. Permanently delete test product via DELETE endpoint
    const delRes = mockRes();
    await catalogHandler(
      { method: 'DELETE', query: { id: 'RKS-TEST-999' }, headers: { 'x-admin-password': '1234' }, body: {} },
      delRes
    );
    assert.equal(delRes.result.statusCode, 200);
    assert.equal(delRes.result.body.ok, true);
    assert.equal(delRes.result.body.imageCleanedUp, true);
    assert.equal(blobs.has('photos/delete-test-photo.jpg'), false);

    // 7. Verify deleted product is gone from catalog, inventory, and /api/products/:id returns 404
    const stored = JSON.parse(blobs.get('catalog/products.json').body);
    assert.equal(stored.products.some((p) => p.id === 'RKS-TEST-999'), false);
    assert.equal(Boolean(stored.inventory['RKS-TEST-999']), false);

    const afterLookupRes = mockRes();
    await productByIdHandler({ method: 'GET', query: { id: 'RKS-TEST-999' }, headers: {} }, afterLookupRes);
    assert.equal(afterLookupRes.result.statusCode, 404);

    // 8. Deleted product cannot be purchased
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

    // 9. Deleting again returns 404 (not found)
    const delAgainRes = mockRes();
    await catalogHandler(
      { method: 'DELETE', query: { id: 'RKS-TEST-999' }, headers: { 'x-admin-password': '1234' }, body: {} },
      delAgainRes
    );
    assert.equal(delAgainRes.result.statusCode, 404);

    // 10. Historical order remains completely intact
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
});
