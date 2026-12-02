async function parse(res) {
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Live catalogue did not return data.');
  }
  return { ...data, httpStatus: res.status };
}

export async function fetchLiveCatalog() {
  const url = `/api/catalog?_=${Date.now()}`;
  return parse(
    await fetch(url, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
    })
  );
}

export async function fetchLiveProduct(id) {
  const url = `/api/catalog?id=${encodeURIComponent(id)}&_=${Date.now()}`;
  return parse(
    await fetch(url, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
    })
  );
}

export async function loginLiveAdmin(password) {
  return parse(
    await fetch('/api/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, action: 'login' }),
    })
  );
}

export async function saveLiveProduct(password, product) {
  return parse(
    await fetch('/api/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, action: 'upsert', product }),
    })
  );
}

export async function deleteLiveProduct(password, id) {
  return parse(
    await fetch(`/api/catalog?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Password': password || '',
      },
      body: JSON.stringify({ password, action: 'delete', id }),
    })
  );
}

export async function saveLivePassword(password, newPassword) {
  return parse(
    await fetch('/api/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, action: 'password', newPassword }),
    })
  );
}

export async function saveLiveCategory(password, category) {
  return parse(
    await fetch('/api/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, action: 'category', category }),
    })
  );
}

export async function saveLiveCategories(password, categories) {
  return parse(
    await fetch('/api/catalog', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, action: 'categories', categories }),
    })
  );
}

export async function uploadLivePhoto(password, { name, mime, data, folder = 'photos' }) {
  return parse(
    await fetch('/api/photo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, name, mime, data, folder }),
    })
  );
}

export async function placeLiveOrder(payload) {
  return parse(
    await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  );
}

export async function fetchLiveOrders(password) {
  return parse(
    await fetch(`/api/orders?_=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'X-Admin-Password': password || '' },
    })
  );
}

export async function lookupLiveOrders(phone) {
  return parse(
    await fetch(`/api/orders?phone=${encodeURIComponent(phone)}&_=${Date.now()}`, {
      cache: 'no-store',
    })
  );
}

export async function updateLiveOrderStatus(password, orderId, status) {
  return parse(
    await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, action: 'status', orderId, status }),
    })
  );
}

export async function deleteLiveOrder(password, orderId) {
  return parse(
    await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, action: 'deleteorder', orderId }),
    })
  );
}
