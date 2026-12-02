import {
  extractAdminPassword,
  json,
  mutateCatalog,
  mutateOrders,
  passwordOk,
  readCatalog,
  readOrders,
} from './_store.js';

function cleanDigits(value) {
  return String(value || '').replace(/\D/g, '').slice(-10);
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return json(res, 200, { ok: true });

  try {
    if (req.method === 'GET') {
      const phone = cleanDigits(req.query?.phone || '');
      const { orders } = await readOrders();
      if (phone.length === 10) {
        const matched = orders.filter((o) => cleanDigits(o.phone || o.mobile) === phone);
        return json(res, 200, { ok: true, orders: matched });
      }

      const catalog = await readCatalog();
      const password = extractAdminPassword(req);
      if (!passwordOk(password, catalog)) {
        return json(res, 401, { ok: false, error: 'Unauthorized' });
      }
      return json(res, 200, { ok: true, orders });
    }

    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Method not allowed' });

    const body = req.body || {};
    const action = String(body.action || 'create').toLowerCase();

    if (action === 'status' || action === 'deleteorder') {
      const password = extractAdminPassword(req, body);
      const catalog = await readCatalog();
      if (!passwordOk(password, catalog)) {
        return json(res, 401, { ok: false, error: 'Unauthorized' });
      }
      const orderId = String(body.orderId || '').trim();
      if (!orderId) return json(res, 400, { ok: false, error: 'Order ID is required.' });

      const outcome = await mutateOrders((current) => {
        const exists = current.orders.some((o) => o.id === orderId);
        if (!exists) return { abort: true, status: 404, body: { ok: false, error: 'Order not found.' } };
        const nextOrders =
          action === 'deleteorder'
            ? current.orders.filter((o) => o.id !== orderId)
            : current.orders.map((o) =>
                o.id === orderId ? { ...o, status: body.status || 'New', order_status: body.status || 'New' } : o
              );
        return { nextOrders };
      });
      if (outcome.abort) return json(res, outcome.status, outcome.body);
      return json(res, 200, { ok: true, orders: outcome.saved.orders });
    }

    // Create order: validate all items against authoritative live catalog & deduct stock atomically.
    const items = Array.isArray(body.items) ? body.items : [];
    const customer = body.customer || {};
    if (!items.length) return json(res, 400, { ok: false, error: 'Add at least one product before checkout.' });
    if (!String(customer.name || '').trim() || !cleanDigits(customer.phone || customer.mobile)) {
      return json(res, 400, { ok: false, error: 'Customer name and valid phone number are required.' });
    }

    let snapshotItems = [];
    let computedTotal = 0;

    const catalogUpdate = await mutateCatalog((current) => {
      const unavailableIds = [];
      const insufficient = [];
      const nextProducts = current.products.map((p) => ({ ...p }));

      snapshotItems = [];
      computedTotal = 0;

      for (const reqItem of items) {
        const itemId = String(reqItem.id || '').trim();
        const qty = Math.max(1, Number(reqItem.qty || 1));
        const idx = nextProducts.findIndex(
          (p) => p.id === itemId && String(p.available || 'YES').toUpperCase() !== 'NO'
        );
        if (idx < 0) {
          unavailableIds.push(itemId || reqItem.name || 'unknown');
          continue;
        }
        const liveProduct = nextProducts[idx];
        if (Number(liveProduct.stock || 0) < qty) {
          insufficient.push(liveProduct.name);
          continue;
        }
        nextProducts[idx].stock = Number(liveProduct.stock) - qty;
        nextProducts[idx].updatedAt = new Date().toISOString();

        const unitPrice = Number(liveProduct.price || 0);
        const lineTotal = unitPrice * qty;
        computedTotal += lineTotal;
        snapshotItems.push({
          id: liveProduct.id,
          sku: liveProduct.sku || '',
          name: liveProduct.name,
          category: liveProduct.category,
          cat: liveProduct.category,
          price: unitPrice,
          qty,
          image_url: liveProduct.image_url,
          img: liveProduct.image_url,
          lineTotal,
        });
      }

      if (unavailableIds.length) {
        return {
          abort: true,
          status: 409,
          body: {
            ok: false,
            error: 'One or more products in your bag have been removed or are no longer available.',
            unavailableIds,
          },
        };
      }
      if (insufficient.length) {
        return {
          abort: true,
          status: 409,
          body: {
            ok: false,
            error: `Insufficient stock for: ${insufficient.join(', ')}`,
          },
        };
      }

      return { nextCatalog: { ...current, products: nextProducts } };
    });

    if (catalogUpdate.abort) {
      return json(res, catalogUpdate.status, catalogUpdate.body);
    }

    const now = new Date().toISOString();
    const orderId = String(body.id || `RKS-${Date.now()}`);
    const orderRecord = {
      id: orderId,
      order_number: orderId,
      bill_no: orderId,
      date: now,
      created_at: now,
      name: String(customer.name || '').trim(),
      customer_name: String(customer.name || '').trim(),
      phone: cleanDigits(customer.phone || customer.mobile),
      mobile: cleanDigits(customer.phone || customer.mobile),
      address: String(customer.address || '').trim(),
      city: String(customer.city || '').trim(),
      pincode: String(customer.pincode || '').trim(),
      note: String(customer.note || '').trim(),
      notes: String(customer.note || '').trim(),
      payment_method: String(customer.payment_method || customer.paymentMethod || ''),
      items: snapshotItems,
      total: computedTotal,
      total_amount: computedTotal,
      status: 'New',
      order_status: 'New',
    };

    await mutateOrders((current) => ({
      nextOrders: [orderRecord, ...current.orders],
    }));

    return json(res, 201, {
      ok: true,
      order: orderRecord,
      products: catalogUpdate.saved.products,
    });
  } catch (err) {
    return json(res, 500, { ok: false, error: err?.message || 'Could not process order.' });
  }
}
