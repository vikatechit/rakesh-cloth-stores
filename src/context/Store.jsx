import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { CATALOG, HERO_SLIDES, REVIEWS } from '../data/catalog';
import { BRAND, CATEGORIES, CATEGORY_FALLBACK_IMAGE, PRICE_TIERS, SHOP_ADDRESS, formatWhatsapp, waLink } from '../data/brand';
import { checkPassword, fetchOrders, fetchProducts, fetchSettings, postAction, uploadImage } from '../lib/sheets';
import {
  deleteLiveOrder,
  deleteLiveProduct,
  fetchLiveCatalog,
  fetchLiveOrders,
  loginLiveAdmin,
  lookupLiveOrders,
  placeLiveOrder,
  saveLiveCategory,
  saveLivePassword,
  saveLiveProduct,
  updateLiveOrderStatus,
  uploadLivePhoto,
} from '../lib/live';
import { orderStamp } from '../lib/format';
import { processPhoto } from '../lib/image';

const StoreContext = createContext(null);

const K = {
  cart: 'rks_cart_v5',
  orders: 'rks_orders_v5',
  hash: 'rks_admin_hash_v5',
  script: 'rks_script_url_v5',
  reviews: 'rks_reviews_v5',
  whatsapp: 'rks_whatsapp_v5',
  addresses: 'rks_addresses_v5',
  social: 'rks_social_v5',
  email: 'rks_email_v5',
  hours: 'rks_hours_v5',
  logo: 'rks_logo_v5',
  maps: 'rks_maps_v5',
  hero: 'rks_hero_v5',
  categories: 'rks_categories_v5',
};

const MAX_DISTINCT = 5;

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function openExternalUrl(url) {
  window.open(url, '_blank', 'noopener,noreferrer');
}

function sheetImage(src) {
  if (!src) return '';
  if (/^https?:/i.test(src) || src.startsWith('/') || src.startsWith('data:')) return src;
  return `/${String(src).replace(/^\.?\//, '')}`;
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function categorySlug(value) {
  const raw = String(value || '').trim();
  const match = CATEGORIES.find(
    (c) => c.id === raw || c.slug === raw || c.title.toLowerCase() === raw.toLowerCase() || c.short.toLowerCase() === raw.toLowerCase()
  );
  return match?.slug || slugify(raw) || 'sarees';
}

function normalizeProductImages(p, local) {
  const hasExplicit = Array.isArray(p?.images);
  const rawList = hasExplicit ? p.images : (local?.images || []);
  const single = sheetImage(p?.image_url || p?.img || '');
  const seen = new Set();
  const list = [];
  const push = (src) => {
    const clean = sheetImage(String(src || '').trim());
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    list.push(clean);
  };
  if (!hasExplicit && single) push(single);
  for (const item of rawList) push(item);
  if (hasExplicit && single && !seen.has(single)) {
    // Only append single fallback if explicit array was empty
    if (!list.length) push(single);
  }
  if (!list.length && local?.image_url) push(local.image_url);
  if (!list.length) push(BRAND.logo);
  return list;
}

function normalizeProduct(p, local) {
  const images = normalizeProductImages(p, local);
  const image = images[0] || BRAND.logo;
  const stock = p.stock == null || p.stock === '' ? (local?.stock ?? 1) : Number(p.stock);
  return {
    id: p.id || local?.id || `RKS-${Date.now()}`,
    sku: String(p.sku || local?.sku || '').trim(),
    name: p.name || local?.name || 'Boutique piece',
    category: categorySlug(p.category || p.cat || local?.category),
    price: p.price === '' || p.price == null || Number.isNaN(Number(p.price)) ? Number(local?.price || 0) : Number(p.price),
    stock: Number.isNaN(stock) ? 1 : stock,
    badge: p.badge || local?.badge || '',
    fabric: p.fabric || local?.fabric || '',
    description: p.description || p.desc || local?.description || 'Premium ethnic wear from Rakesh Cloth Stores, Kurmannapalem.',
    image_url: image,
    img: image,
    images,
    available: String(p.available || 'YES').toUpperCase() === 'NO' ? 'NO' : 'YES',
    active: String(p.available || 'YES').toUpperCase() === 'NO' ? 0 : 1,
    isTest: Boolean(p.isTest ?? local?.isTest),
  };
}

function normalizeOrder(order) {
  let items = order.items || [];
  if (typeof items === 'string') {
    try { items = JSON.parse(items || '[]'); } catch { items = []; }
  }
  const status = order.status || order.order_status || 'New';
  const id = order.id || order.order_number || orderStamp();
  const name = order.name || order.customer_name || '';
  const phone = String(order.phone || order.mobile || '').replace(/\D/g, '');
  const address = order.address || '';
  return {
    ...order,
    id,
    order_number: order.order_number || id,
    bill_no: order.bill_no || id,
    date: order.date || order.created_at || new Date().toISOString(),
    created_at: order.created_at || order.date || new Date().toISOString(),
    name,
    customer_name: name,
    phone,
    mobile: phone.slice(-10),
    address,
    city: order.city || '',
    pincode: order.pincode || '',
    note: order.note || order.notes || '',
    notes: order.notes || order.note || '',
    payment_method: order.payment_method || order.paymentMethod || '',
    items,
    total: Number(order.total ?? order.total_amount ?? 0),
    total_amount: Number(order.total_amount ?? order.total ?? 0),
    status,
    order_status: status,
  };
}

export function StoreProvider({ children }) {
  const [cart, setCart] = useState(() => {
    const saved = read(K.cart, []);
    return Array.isArray(saved) ? saved : [];
  });
  const [orders, setOrders] = useState(() => read(K.orders, []).map(normalizeOrder));
  const [localReviews, setLocalReviews] = useState(() => {
    const saved = read(K.reviews, []);
    return saved.length ? saved : REVIEWS;
  });
  const [scriptUrl, setScriptUrlState] = useState(() => localStorage.getItem(K.script) || BRAND.scriptUrl);
  const [whatsapp, setWhatsappState] = useState(() => localStorage.getItem(K.whatsapp) || BRAND.whatsapp);
  const [addresses, setAddresses] = useState(() => {
    const saved = read(K.addresses, []);
    return saved.length ? saved : [SHOP_ADDRESS];
  });
  const [social, setSocial] = useState(() => read(K.social, {
    instagram: BRAND.instagram,
    facebook: BRAND.facebook,
    youtube: BRAND.youtube,
    maps: BRAND.maps,
  }));
  const [email, setEmail] = useState(() => localStorage.getItem(K.email) || BRAND.email);
  const [hours, setHours] = useState(() => localStorage.getItem(K.hours) || BRAND.hours);
  const [logoUrl, setLogoUrl] = useState(() => localStorage.getItem(K.logo) || BRAND.logo);
  const [heroSlides, setHeroSlides] = useState(() => {
    const saved = read(K.hero, []);
    return saved.length ? saved : HERO_SLIDES;
  });
  const [categoryRows, setCategoryRows] = useState(() => {
    const saved = read(K.categories, []);
    if (!Array.isArray(saved) || !saved.length) return CATEGORIES;
    return saved.map((c) => {
      const url = String(c?.image_url || '').trim();
      const cleanUrl = /images\.unsplash\.com/i.test(url) ? '' : url;
      return {
        ...c,
        mode: c?.mode === 'manual' || c?.mode === 'auto' ? c.mode : (cleanUrl ? 'manual' : 'auto'),
        image_url: cleanUrl,
      };
    });
  });
  const [sheetProducts, setSheetProducts] = useState(null);
  const [liveProducts, setLiveProducts] = useState([]);
  const [liveLoaded, setLiveLoaded] = useState(false);
  const [sheetNote, setSheetNote] = useState('');
  const [authed, setAuthed] = useState(
    () => sessionStorage.getItem('rks_admin_session_v5') === 'yes' && Boolean(sessionStorage.getItem('rks_admin_pw'))
  );
  const [cartOpen, setCartOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [modals, setModals] = useState({});
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [galleryIndex, setGalleryIndex] = useState(0);
  const [lastCreatedOrder, setLastCreatedOrder] = useState(null);
  const [viewingOrder, setViewingOrder] = useState(null);
  const [activeCategory, setActiveCategory] = useState('all');
  const [activePriceTier, setActivePriceTier] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeReviewIndex, setActiveReviewIndex] = useState(0);
  const [toast, setToast] = useState('');

  useEffect(() => {
    localStorage.removeItem('rks_custom_products_v5');
    localStorage.removeItem('rks_hidden_v5');
  }, []);

  useEffect(() => { localStorage.setItem(K.cart, JSON.stringify(cart)); }, [cart]);
  useEffect(() => { localStorage.setItem(K.orders, JSON.stringify(orders)); }, [orders]);
  useEffect(() => { localStorage.setItem(K.reviews, JSON.stringify(localReviews)); }, [localReviews]);
  useEffect(() => { localStorage.setItem(K.hero, JSON.stringify(heroSlides)); }, [heroSlides]);
  useEffect(() => { localStorage.setItem(K.categories, JSON.stringify(categoryRows)); }, [categoryRows]);

  const phone = formatWhatsapp(whatsapp);

  const persistCart = useCallback((next) => setCart(next), []);
  const openModal = useCallback((id) => setModals((m) => ({ ...m, [id]: true })), []);
  const closeModal = useCallback((id) => setModals((m) => ({ ...m, [id]: false })), []);
  const openCart = useCallback(() => setCartOpen(true), []);
  const closeCart = useCallback(() => setCartOpen(false), []);

  const showToast = useCallback((msg) => {
    setToast(msg);
    window.clearTimeout(showToast._t);
    showToast._t = window.setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => {
    if (!scriptUrl) return undefined;
    let cancel = false;
    fetchSettings(scriptUrl)
      .then((data) => {
        if (cancel || !data?.ok) return;
        if (data.whatsapp) {
          const next = formatWhatsapp(data.whatsapp);
          localStorage.setItem(K.whatsapp, next.whatsapp);
          setWhatsappState(next.whatsapp);
        }
        if (Array.isArray(data.addresses) && data.addresses.length) {
          localStorage.setItem(K.addresses, JSON.stringify(data.addresses));
          setAddresses(data.addresses);
        }
        const nextSocial = {
          instagram: data.instagram ?? BRAND.instagram,
          facebook: data.facebook ?? '',
          youtube: data.youtube ?? BRAND.youtube,
          maps: data.maps ?? BRAND.maps,
        };
        localStorage.setItem(K.social, JSON.stringify(nextSocial));
        setSocial(nextSocial);
        if (data.email != null) {
          localStorage.setItem(K.email, data.email);
          setEmail(data.email);
        }
        if (data.hours) {
          localStorage.setItem(K.hours, data.hours);
          setHours(data.hours);
        }
        if (data.logo) {
          localStorage.setItem(K.logo, data.logo);
          setLogoUrl(data.logo);
        }
        if (Array.isArray(data.hero) && data.hero.length) setHeroSlides(data.hero);
        if (Array.isArray(data.categories) && data.categories.length) setCategoryRows(data.categories);
      })
      .catch(() => {});
    return () => { cancel = true; };
  }, [scriptUrl]);

  const applyLiveProducts = useCallback((data) => {
    if (!data?.ok) return;
    if (Array.isArray(data.categories) && data.categories.length) {
      setCategoryRows(data.categories);
    }
    if (!Array.isArray(data.products)) return;
    const normalized = data.products.map((p) => normalizeProduct(p));
    setLiveProducts(normalized);
    setLiveLoaded(true);
    setSheetNote('Catalogue is live across all devices.');

    const byId = new Map(normalized.map((p) => [p.id, p]));
    setCart((prev) => {
      const next = prev
        .map((item) => {
          const live = byId.get(item.id);
          if (!live || live.available === 'NO' || live.stock <= 0) return null;
          return {
            ...item,
            name: live.name,
            price: live.price,
            image_url: live.image_url,
            img: live.image_url,
            qty: Math.min(Number(item.qty || 1), Number(live.stock)),
          };
        })
        .filter(Boolean);
      return next.length === prev.length && next.every((v, i) => v.qty === prev[i]?.qty && v.price === prev[i]?.price)
        ? prev
        : next;
    });

    setSelectedProduct((prev) => {
      if (!prev) return prev;
      const live = byId.get(prev.id);
      if (!live || live.available === 'NO') return null;
      return live;
    });
  }, []);

  const refreshCatalog = useCallback(async () => {
    try {
      const data = await fetchLiveCatalog();
      if (data?.ok && Array.isArray(data.products)) {
        applyLiveProducts(data);
        return data.products;
      }
    } catch {
      /* retain last known state if momentarily offline */
    }
    return null;
  }, [applyLiveProducts]);

  const allProducts = useMemo(() => {
    if (liveLoaded) {
      return liveProducts.filter((p) => p.available !== 'NO');
    }
    const map = new Map();
    const add = (list) => {
      (list || []).forEach((raw) => {
        const prev = map.get(raw.id);
        const p = normalizeProduct(raw, prev);
        map.set(p.id, p);
      });
    };
    add(CATALOG);
    add(sheetProducts);
    return [...map.values()].filter((p) => p.available !== 'NO');
  }, [liveLoaded, liveProducts, sheetProducts]);

  const products = useMemo(
    () => allProducts.filter((p) => p.available !== 'NO' && p.stock > 0),
    [allProducts]
  );

  const storefrontProducts = useMemo(
    () => allProducts.filter((p) => p.available !== 'NO'),
    [allProducts]
  );

  const resolvedCategories = useMemo(
    () =>
      categoryRows.map((cat) => {
        const mode = cat?.mode === 'manual' ? 'manual' : 'auto';
        const manualUrl = String(cat?.image_url || '').trim();
        const validManual = manualUrl && !/images\.unsplash\.com/i.test(manualUrl) ? manualUrl : '';

        if (mode === 'manual' && validManual) {
          return {
            ...cat,
            mode,
            image_url: validManual,
            displayImage: validManual,
            imageSource: 'manual',
            isFallback: false,
            sourceProductName: '',
          };
        }

        if (mode === 'auto') {
          const slug = String(cat?.slug || cat?.id || '').toLowerCase();
          const eligible = storefrontProducts.filter((p) => {
            if (!p || p.available === 'NO' || p.category !== slug) return false;
            const firstImg = String(p.images?.[0] || p.image_url || p.img || '').trim();
            return Boolean(firstImg) && firstImg !== CATEGORY_FALLBACK_IMAGE && !/images\.unsplash\.com/i.test(firstImg);
          });
          if (eligible.length) {
            const chosen = eligible[0];
            const firstImg = String(chosen.images?.[0] || chosen.image_url || chosen.img).trim();
            return {
              ...cat,
              mode,
              image_url: validManual,
              displayImage: firstImg,
              imageSource: 'auto',
              isFallback: false,
              sourceProductName: chosen.name,
            };
          }
        }

        return {
          ...cat,
          mode,
          image_url: validManual,
          displayImage: CATEGORY_FALLBACK_IMAGE,
          imageSource: 'fallback',
          isFallback: true,
          sourceProductName: '',
        };
      }),
    [categoryRows, storefrontProducts]
  );

  useEffect(() => {
    refreshCatalog();

    const onFocusOrShow = () => {
      refreshCatalog();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshCatalog();
    };
    window.addEventListener('focus', onFocusOrShow);
    window.addEventListener('pageshow', onFocusOrShow);
    document.addEventListener('visibilitychange', onVisibility);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshCatalog();
    }, 15000);

    return () => {
      window.removeEventListener('focus', onFocusOrShow);
      window.removeEventListener('pageshow', onFocusOrShow);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(timer);
    };
  }, [refreshCatalog]);

  useEffect(() => {
    if (!scriptUrl) {
      setSheetProducts(null);
      return undefined;
    }
    let cancel = false;
    setSheetNote('Reading products from Google Sheet…');
    fetchProducts(scriptUrl)
      .then((data) => {
        if (cancel) return;
        if (data?.ok && Array.isArray(data.products) && data.products.length) {
          setSheetProducts(data.products.map((p) => normalizeProduct(p, CATALOG.find((c) => c.id === p.id || c.name.toLowerCase() === String(p.name || '').toLowerCase()))));
          setSheetNote('Prices and items are live from your Google Sheet.');
        } else {
          setSheetProducts(null);
          setSheetNote('Sheet connected, but the Products tab is empty. The website catalogue is showing.');
        }
      })
      .catch(() => {
        if (cancel) return;
        setSheetProducts(null);
        setSheetNote('Could not reach Google Sheet. The website catalogue is showing.');
      });
    return () => { cancel = true; };
  }, [scriptUrl]);

  const priceTiers = PRICE_TIERS;
  const filteredProducts = useMemo(() => {
    const tier = priceTiers.find((t) => t.id === activePriceTier) || PRICE_TIERS[0];
    const q = searchQuery.trim().toLowerCase();
    return storefrontProducts.filter((p) => {
      const catOk = activeCategory === 'all' || p.category === activeCategory;
      const priceOk = p.price >= Number(tier.min) && p.price <= Number(tier.max);
      if (!catOk || !priceOk) return false;
      if (!q) return true;
      return [p.name, p.sku, p.id, p.category, p.fabric, p.description]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(q));
    });
  }, [storefrontProducts, activeCategory, activePriceTier, priceTiers, searchQuery]);

  const filterStatusText = useMemo(() => {
    const cat = activeCategory === 'all' ? 'All collections' : activeCategory;
    const tier = priceTiers.find((t) => t.id === activePriceTier);
    const searchBit = searchQuery.trim() ? ` • "${searchQuery.trim()}"` : '';
    return `Showing ${filteredProducts.length} pieces • ${cat} • ${tier?.title || 'All prices'}${searchBit}`;
  }, [filteredProducts.length, activeCategory, activePriceTier, priceTiers, searchQuery]);

  const cartCount = cart.reduce((s, i) => s + Number(i.qty || 0), 0);
  const cartTotal = cart.reduce((s, i) => s + Number(i.price || 0) * Number(i.qty || 0), 0);

  const storeSettings = useMemo(() => ({
    whatsapp_number: phone.whatsapp,
    logo_url: logoUrl || BRAND.logo,
    instagram_url: social.instagram,
    youtube_url: social.youtube,
    facebook_url: social.facebook,
    maps_url: social.maps || BRAND.maps,
    shop_hours: hours,
    email,
  }), [phone.whatsapp, logoUrl, social, hours, email]);

  const productById = (id) => allProducts.find((p) => p.id === id);

  const addToCartDirect = useCallback((productId) => {
    const p = productById(productId);
    if (!p || p.available === 'NO' || p.stock < 1) {
      showToast('This piece is no longer available.');
      return;
    }
    const existing = cart.find((x) => x.id === productId);
    if (!existing && cart.length >= MAX_DISTINCT) {
      alert('Maximum 5 different products can be added to the bag.');
      return;
    }
    if (existing && existing.qty >= p.stock) {
      alert('No more stock available for this piece.');
      return;
    }
    const next = existing
      ? cart.map((x) => (x.id === productId ? { ...x, qty: x.qty + 1 } : x))
      : [...cart, { id: p.id, sku: p.sku || '', name: p.name, price: p.price, qty: 1, image_url: p.image_url, img: p.image_url, category: p.category }];
    persistCart(next);
    openCart();
    showToast(`${p.name} added to your bag`);
  }, [cart, persistCart, openCart, allProducts, showToast]);

  const updateCartQty = useCallback((id, delta) => {
    const p = productById(id);
    if (!p) {
      persistCart(cart.filter((x) => x.id !== id));
      return;
    }
    const next = cart
      .map((x) => {
        if (x.id !== id) return x;
        const qty = x.qty + delta;
        if (p && qty > p.stock) return { ...x, qty: p.stock };
        return { ...x, qty };
      })
      .filter((x) => x.qty > 0);
    persistCart(next);
  }, [cart, persistCart, allProducts]);

  const openProductDetail = useCallback((id) => {
    setSelectedProduct(productById(id) || null);
    setGalleryIndex(0);
    openModal('productDetailModal');
  }, [openModal, allProducts]);

  const openWhatsAppInquiry = useCallback((message) => {
    openExternalUrl(waLink(message, phone.whatsapp));
  }, [phone.whatsapp]);

  const orderCartOnWhatsApp = useCallback(() => {
    if (!cart.length) return;
    const lines = ['*RAKESH CLOTH STORES — ORDER REQUEST*', '', ...cart.flatMap((p, i) => [
      `${i + 1}. ${p.name} | ₹${Number(p.price).toLocaleString('en-IN')} | Qty: ${p.qty}`,
      p.image_url ? `Photo: ${p.image_url}` : '',
    ]), '', `Total: ₹${cartTotal.toLocaleString('en-IN')}`, '', 'Please confirm availability.'];
    openExternalUrl(waLink(lines.filter(Boolean).join('\n'), phone.whatsapp));
  }, [cart, cartTotal, phone.whatsapp]);

  const placeOrderStart = useCallback(() => {
    if (!cart.length) {
      alert('Please add at least one product.');
      return;
    }
    closeCart();
  }, [cart.length, closeCart]);

  const placeOrder = async (customer) => {
    const id = orderStamp();
    const requestItems = cart.map((line) => ({
      id: line.id,
      sku: line.sku || '',
      name: line.name,
      qty: line.qty,
      price: line.price,
      image_url: line.image_url,
      img: line.image_url,
      cat: line.category,
      category: line.category,
      lineTotal: Number(line.price) * Number(line.qty),
    }));

    const liveRes = await placeLiveOrder({
      id,
      customer: {
        name: customer.name,
        phone: customer.phone || customer.mobile,
        mobile: customer.mobile || customer.phone,
        address: [customer.address, customer.city, customer.pincode].filter(Boolean).join(', '),
        city: customer.city || '',
        pincode: customer.pincode || '',
        paymentMethod: customer.paymentMethod || customer.payment_method || '',
        note: customer.note || customer.notes || '',
      },
      items: requestItems,
      total: cartTotal,
    });

    if (!liveRes?.ok) {
      await refreshCatalog();
      throw new Error(liveRes?.error || 'Could not place order. Please review your bag.');
    }

    if (Array.isArray(liveRes.products)) {
      applyLiveProducts({ ok: true, products: liveRes.products });
    }

    const order = normalizeOrder(liveRes.order);
    setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
    persistCart([]);
    setLastCreatedOrder(order);
    setViewingOrder(order);

    if (scriptUrl) {
      try {
        await postAction(scriptUrl, 'order', {
          customer: {
            name: order.name,
            phone: order.phone,
            address: order.address,
            note: [order.payment_method, order.note].filter(Boolean).join(' | '),
          },
          items: order.items,
          total: order.total,
        });
      } catch {
        /* live backend order already saved */
      }
    }
    return order;
  };

  const handleCheckoutSubmit = useCallback(async (formData) => {
    if (!cart.length) {
      alert('Please add at least one product.');
      return null;
    }
    return placeOrder({
      name: formData.name,
      phone: formData.mobile || formData.phone,
      mobile: formData.mobile || formData.phone,
      address: formData.address,
      city: formData.city,
      pincode: formData.pincode,
      paymentMethod: formData.paymentMethod,
      note: formData.notes || formData.note,
    });
  }, [cart, cartTotal, scriptUrl, persistCart, refreshCatalog, applyLiveProducts]);

  const sendWhatsAppReceipt = useCallback(() => {
    const order = lastCreatedOrder || viewingOrder;
    if (!order) return;
    const itemsText = (order.items || [])
      .map((i) => `• ${i.name} × ${i.qty} — ₹${(Number(i.price) * Number(i.qty)).toLocaleString('en-IN')}`)
      .join('\n');
    const msg =
      `*RAKESH CLOTH STORES — ORDER CONFIRMATION*\n\n` +
      `Bill: ${order.bill_no || order.id}\n` +
      `Order: ${order.order_number || order.id}\n` +
      `Customer: ${order.customer_name}\n` +
      `Mobile: ${order.mobile}\n` +
      `Address: ${order.address}\n` +
      `Status: ${order.order_status}\n` +
      `Total: ₹${Number(order.total_amount).toLocaleString('en-IN')}\n\n` +
      `Items:\n${itemsText}\n\n` +
      `Please confirm my order. Thank you!`;
    openExternalUrl(waLink(msg, phone.whatsapp));
  }, [lastCreatedOrder, viewingOrder, phone.whatsapp]);

  const openWhatsAppVideoCall = useCallback((order) => {
    if (!order || String(order.order_status) !== 'Confirmed') {
      alert('WhatsApp video call opens only after the store confirms your order.');
      return;
    }
    const itemsText = (order.items || []).map((i) => `• ${i.name} × ${i.qty}`).join('\n');
    const msg =
      `Hello Rakesh Cloth Stores,\n\n` +
      `My order is confirmed. Please start a *WhatsApp video call* so I can see the product live.\n\n` +
      `Bill: ${order.bill_no || order.id}\n` +
      `Order: ${order.order_number || order.id}\n` +
      `Customer: ${order.customer_name}\n` +
      `Mobile: ${order.mobile}\n\n` +
      `Items:\n${itemsText}\n\n` +
      `Thank you.`;
    openExternalUrl(waLink(msg, phone.whatsapp));
  }, [phone.whatsapp]);

  const lookupCustomerOrders = useCallback(async (mobile) => {
    const digits = String(mobile || '').replace(/\D/g, '').slice(-10);
    if (digits.length < 10) {
      alert('Enter a 10-digit mobile number.');
      return [];
    }
    const local = orders.filter((o) => String(o.mobile || o.phone || '').replace(/\D/g, '').slice(-10) === digits);
    const byId = new Map(local.map((o) => [o.id, o]));
    try {
      const live = await lookupLiveOrders(digits);
      if (live?.ok && Array.isArray(live.orders)) {
        live.orders.map(normalizeOrder).forEach((o) => byId.set(o.id, o));
      }
    } catch {
      /* ignore network failure */
    }
    if (scriptUrl) {
      try {
        const u = new URL(scriptUrl);
        u.searchParams.set('action', 'lookup');
        u.searchParams.set('phone', digits);
        u.searchParams.set('v', String(Date.now()));
        const data = JSON.parse(await (await fetch(u.toString())).text());
        if (data?.ok && Array.isArray(data.orders)) {
          data.orders.map(normalizeOrder).forEach((o) => byId.set(o.id, o));
        }
      } catch {
        /* local lookup is enough */
      }
    }
    return [...byId.values()];
  }, [orders, scriptUrl]);

  const handleReviewSubmit = useCallback(async (payload) => {
    const row = {
      id: `rv-${Date.now()}`,
      name: payload.name,
      city: payload.city,
      outfit: payload.outfit,
      rating: payload.rating || 5,
      comment: payload.comment,
      media_url: payload.media_url || '',
      is_video: payload.is_video ? 1 : 0,
    };
    setLocalReviews((prev) => [row, ...prev]);
    if (scriptUrl) {
      try { await postAction(scriptUrl, 'review', row); } catch { /* local is enough */ }
    }
    alert('Thank you. Your look is saved.');
    closeModal('writeReviewModal');
  }, [scriptUrl, closeModal]);

  const handleReviewMediaUpload = useCallback(async (file) => {
    if (!file) return null;
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve({ url: e.target.result, isVideo: file.type.startsWith('video') });
      reader.readAsDataURL(file);
    });
  }, []);

  const localPasswordOk = async (password) => {
    const hash = await sha256(password);
    const saved = localStorage.getItem(K.hash);
    if (!saved) return hash === await sha256(BRAND.defaultPassword);
    return hash === saved;
  };

  const passwordMatches = async (password) => {
    try {
      const res = await loginLiveAdmin(password);
      if (res?.ok) return true;
      if (res?.httpStatus === 401) return false;
    } catch {
      /* fallback only when backend unreachable */
    }
    if (await localPasswordOk(password)) return true;
    if (!scriptUrl) return false;
    try {
      const data = await checkPassword(scriptUrl, password);
      if (data?.ok === false && /unauthor/i.test(String(data.error || ''))) return false;
      if (data?.ok) return true;
      const sheetOrders = await fetchOrders(scriptUrl, password);
      if (sheetOrders?.ok) return true;
      if (sheetOrders && sheetOrders.ok === false) return false;
    } catch {
      /* sheet unreachable */
    }
    return false;
  };

  const login = async (password) => {
    const ok = await passwordMatches(password);
    if (!ok) return false;
    localStorage.setItem(K.hash, await sha256(password));
    sessionStorage.setItem('rks_admin_session_v5', 'yes');
    sessionStorage.setItem('rks_admin_pw', password);
    setAuthed(true);
    return true;
  };

  const logout = () => {
    sessionStorage.removeItem('rks_admin_session_v5');
    sessionStorage.removeItem('rks_admin_pw');
    setAuthed(false);
  };

  const handleAdminLogin = useCallback(async (_username, password) => {
    const ok = await login(password);
    if (!ok) {
      alert('Invalid password.');
      return false;
    }
    closeModal('adminLoginModal');
    window.location.assign('/admin');
    return true;
  }, []);

  const changePassword = async (current, next) => {
    if (!(await passwordMatches(current))) return { ok: false, error: 'Current password is incorrect.' };
    if (!next || next.length < 4) return { ok: false, error: 'Use at least 4 characters.' };
    const live = await saveLivePassword(current, next);
    if (!live?.ok) return { ok: false, error: live?.error || 'Could not update password on live server.' };
    if (scriptUrl) {
      try {
        const data = await postAction(scriptUrl, 'password', { password: current, newPassword: next });
        if (!data?.ok) return { ok: false, error: data?.error || 'Google Sheet did not accept the new password.' };
      } catch {
        return { ok: false, error: 'Google Sheet could not be reached, so the password was not changed.' };
      }
    }
    localStorage.setItem(K.hash, await sha256(next));
    sessionStorage.setItem('rks_admin_pw', next);
    return { ok: true };
  };

  const setScriptUrl = (url) => {
    const clean = url.trim();
    localStorage.setItem(K.script, clean);
    setScriptUrlState(clean);
  };

  const syncOrders = async () => {
    const password = sessionStorage.getItem('rks_admin_pw') || '';
    const merged = new Map();
    let liveOk = false;
    try {
      const live = await fetchLiveOrders(password);
      if (live?.ok && Array.isArray(live.orders)) {
        liveOk = true;
        live.orders.map(normalizeOrder).forEach((o) => merged.set(o.id, o));
      }
    } catch {
      /* continue to Google Sheet if configured */
    }

    if (scriptUrl) {
      const data = await fetchOrders(scriptUrl, password);
      if (data?.ok) {
        (data.orders || []).map(normalizeOrder).forEach((o) => merged.set(o.id, o));
      } else if (!liveOk) {
        return { ok: false, error: data?.error || 'Sheet refused the request.' };
      }
    }

    if (!liveOk && !scriptUrl) {
      return { ok: false, error: 'Could not sync orders from server.' };
    }

    const incoming = [...merged.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    setOrders(incoming);
    return { ok: true, count: incoming.length };
  };

  const updateStatus = async (orderId, status) => {
    const previous = orders.find((o) => o.id === orderId)?.status || 'New';
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status, order_status: status } : o)));
    if (viewingOrder?.id === orderId) setViewingOrder((o) => ({ ...o, status, order_status: status }));
    const password = sessionStorage.getItem('rks_admin_pw') || '';
    try {
      const live = await updateLiveOrderStatus(password, orderId, status);
      if (!live?.ok && live?.httpStatus !== 404) {
        setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status: previous, order_status: previous } : o)));
        return { ok: false, error: live?.error || 'Could not save the status.' };
      }
    } catch {
      /* fallback to sheet if configured */
    }
    if (!scriptUrl) return { ok: true };
    try {
      const data = await postAction(scriptUrl, 'status', { password, orderId, status });
      if (!data?.ok) {
        setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status: previous, order_status: previous } : o)));
        return { ok: false, error: data?.error || 'Could not save the status.' };
      }
    } catch {
      setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status: previous, order_status: previous } : o)));
      return { ok: false, error: 'Could not reach Google Sheet.' };
    }
    return { ok: true };
  };

  const confirmOrder = useCallback(async (id) => updateStatus(id, 'Confirmed'), [orders, scriptUrl, viewingOrder]);
  const finishDelivery = useCallback(async (id) => updateStatus(id, 'Delivered'), [orders, scriptUrl]);

  const deleteOrder = async (orderId) => {
    const password = sessionStorage.getItem('rks_admin_pw') || '';
    try {
      const live = await deleteLiveOrder(password, orderId);
      if (!live?.ok && live?.httpStatus !== 404) {
        return { ok: false, error: live?.error || 'Could not delete that order.' };
      }
    } catch {
      /* continue */
    }
    if (scriptUrl) {
      try {
        const data = await postAction(scriptUrl, 'deleteorder', { password, orderId });
        if (!data?.ok) return { ok: false, error: data?.error || 'Could not delete that order.' };
      } catch {
        return { ok: false, error: 'Could not reach Google Sheet.' };
      }
    }
    setOrders((prev) => prev.filter((o) => o.id !== orderId));
    return { ok: true };
  };

  const saveShop = async (patch) => {
    if (Array.isArray(patch.addresses)) {
      localStorage.setItem(K.addresses, JSON.stringify(patch.addresses));
      setAddresses(patch.addresses);
    }
    if (patch.email != null) {
      localStorage.setItem(K.email, patch.email);
      setEmail(patch.email);
    }
    if (patch.hours != null) {
      localStorage.setItem(K.hours, patch.hours);
      setHours(patch.hours);
    }
    if (patch.logo != null) {
      localStorage.setItem(K.logo, patch.logo);
      setLogoUrl(patch.logo);
    }
    if (patch.instagram != null || patch.facebook != null || patch.youtube != null || patch.maps != null) {
      const next = {
        instagram: patch.instagram ?? social.instagram,
        facebook: patch.facebook ?? social.facebook,
        youtube: patch.youtube ?? social.youtube,
        maps: patch.maps ?? social.maps,
      };
      localStorage.setItem(K.social, JSON.stringify(next));
      setSocial(next);
    }
    if (Array.isArray(patch.hero)) setHeroSlides(patch.hero);
    if (Array.isArray(patch.categories)) setCategoryRows(patch.categories);
    if (!scriptUrl) {
      return { ok: true, warning: 'Saved on this browser. Connect the Google Sheet so every visitor sees it.' };
    }
    const password = sessionStorage.getItem('rks_admin_pw') || '';
    try {
      const data = await postAction(scriptUrl, 'shop', { password, ...patch });
      if (!data?.ok) return { ok: true, warning: data?.error || 'Saved locally. Google Sheet did not accept the change.' };
    } catch {
      return { ok: true, warning: 'Saved on this website. Google Sheet could not be updated.' };
    }
    return { ok: true };
  };

  const saveProductPhoto = async (file, { folder = 'photos' } = {}) => {
    if (!file) return { ok: false, error: 'Choose a photo first.' };
    let processed;
    try {
      processed = await processPhoto(file);
    } catch (err) {
      return { ok: false, error: err?.message || 'This photo could not be used.' };
    }
    const password = sessionStorage.getItem('rks_admin_pw') || '';
    const base64 = processed.dataUrl.split(',')[1] || '';
    try {
      const live = await uploadLivePhoto(password, {
        name: processed.name,
        mime: processed.mime,
        data: base64,
        folder,
      });
      if (live?.ok && live.url) return { ok: true, url: live.url };
      if (live?.httpStatus === 400 || live?.httpStatus === 401) {
        return { ok: false, error: live?.error || 'Could not upload this photo.' };
      }
    } catch {
      /* try Google Drive next */
    }
    if (scriptUrl) {
      try {
        const data = await uploadImage(scriptUrl, {
          password,
          name: processed.name,
          mime: processed.mime,
          data: base64,
        });
        if (data?.ok && data.url) return { ok: true, url: data.url };
      } catch {
        /* fall through */
      }
    }
    return { ok: false, error: 'The photo could not be saved for every phone. Check the internet and try again.' };
  };

  const saveCategoryPhoto = async (file) => {
    if (!file) return { ok: false, error: 'Choose an image file first.' };
    const type = String(file.type || '').toLowerCase();
    const name = String(file.name || '').toLowerCase();
    const allowedType = ['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/webp'].includes(type);
    const allowedExt = /\.(jpe?g|png|webp)$/i.test(name);
    if (!allowedType && !allowedExt) {
      return { ok: false, error: 'Please select a JPG, JPEG, PNG, or WEBP image.' };
    }
    if (file.size > 15 * 1024 * 1024) {
      return { ok: false, error: 'Image file is too large. Please choose an image under 15 MB.' };
    }
    return saveProductPhoto(file, { folder: 'categories' });
  };

  const addProduct = async (draft) => {
    const name = String(draft.name || '').trim();
    const sku = String(draft.sku || '').trim();
    if (!name) return { ok: false, error: 'Item name is required.' };
    if (allProducts.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, error: 'That item is already on the website.' };
    }
    if (sku && allProducts.some((p) => p.sku && p.sku.toLowerCase() === sku.toLowerCase())) {
      return { ok: false, error: 'A product with that SKU already exists.' };
    }
    const categoryRaw = String(draft.category || draft.cat || 'sarees').trim() || 'sarees';
    const isTest = Boolean(
      draft.isTest ||
      categoryRaw.toLowerCase().includes('test') ||
      sku.toUpperCase().startsWith('DELETE-TEST') ||
      name.toUpperCase().includes('DELETE TEST')
    );
    const draftImages = Array.isArray(draft.images) ? draft.images.filter(Boolean) : [];
    const primaryImg = (draftImages[0] || draft.img || draft.image_url || '').trim() || BRAND.logo;
    const product = normalizeProduct({
      id: draft.id || `RKS-${Date.now()}`,
      sku,
      name,
      category: categoryRaw,
      price: draft.price === '' || draft.price == null ? 0 : Number(draft.price),
      stock: draft.stock === '' || draft.stock == null ? 1 : Number(draft.stock),
      badge: draft.badge || (isTest ? 'TEST' : 'NEW'),
      fabric: draft.fabric || '',
      img: primaryImg,
      image_url: primaryImg,
      images: draftImages.length ? draftImages : [primaryImg],
      desc: (draft.desc || draft.description || '').trim(),
      available: 'YES',
      isTest,
    });
    if ((product.images || []).some((u) => String(u).startsWith('data:'))) {
      return { ok: false, error: 'Save photos with Take photo or Gallery first so every phone can see them.' };
    }
    const password = sessionStorage.getItem('rks_admin_pw') || '';
    try {
      const live = await saveLiveProduct(password, product);
      if (!live?.ok) {
        return { ok: false, error: live?.error || 'Could not publish this piece to the live website.' };
      }
      applyLiveProducts(live);
    } catch {
      return { ok: false, error: 'Could not publish this piece to the live website. Try again.' };
    }
    if (scriptUrl) {
      try {
        await postAction(scriptUrl, 'addproduct', {
          password,
          ...product,
          cat: product.category,
          img: product.image_url,
          image_url: product.image_url,
          desc: product.description,
        });
      } catch {
        /* live site already has the item */
      }
    }
    return { ok: true, product };
  };

  const updateProduct = async (id, patch) => {
    const current = productById(id);
    const mergedPatch = { ...patch };
    if (Array.isArray(patch.images)) {
      const cleanList = patch.images.map((u) => String(u || '').trim()).filter(Boolean);
      const primary = cleanList[0] || patch.image_url || patch.img || BRAND.logo;
      mergedPatch.images = cleanList.length ? cleanList : [primary];
      mergedPatch.image_url = primary;
      mergedPatch.img = primary;
    }
    const next = normalizeProduct({ ...(current || {}), ...mergedPatch, id }, current);
    if ((next.images || []).some((u) => String(u).startsWith('data:'))) {
      return { ok: false, error: 'Save photos with Take photo or Gallery first so every phone can see them.' };
    }
    const password = sessionStorage.getItem('rks_admin_pw') || '';
    try {
      const live = await saveLiveProduct(password, next);
      if (live?.ok) applyLiveProducts(live);
      else return { ok: false, error: live?.error || 'Could not update the live website.' };
    } catch {
      return { ok: false, error: 'Could not update the live website. Try again.' };
    }
    if (scriptUrl) {
      try { await postAction(scriptUrl, 'updateproduct', { password, id, ...mergedPatch }); } catch { /* live site already updated */ }
    }
    return { ok: true, product: next };
  };

  const deleteProduct = async (id) => {
    const password = sessionStorage.getItem('rks_admin_pw') || '';
    if (!password) {
      return { ok: false, error: 'Admin session expired. Please log in again.' };
    }
    let live;
    try {
      live = await deleteLiveProduct(password, id);
    } catch {
      return { ok: false, error: 'Could not reach the backend server to delete this product.' };
    }
    if (!live?.ok) {
      if (live?.httpStatus === 401) {
        logout();
      }
      return { ok: false, error: live?.error || 'Failed to delete product from database.' };
    }

    applyLiveProducts(live);
    setCart((prev) => prev.filter((item) => item.id !== id));
    if (selectedProduct?.id === id) {
      setSelectedProduct(null);
      closeModal('productDetailModal');
    }

    if (scriptUrl) {
      try { await postAction(scriptUrl, 'deleteproduct', { password, id }); } catch { /* live db already deleted */ }
    }
    return { ok: true, deletedId: id, imageCleanedUp: Boolean(live.imageCleanedUp) };
  };

  const restockProduct = async (id, add) => {
    const p = productById(id);
    if (!p) return { ok: false, error: 'Product not found.' };
    return updateProduct(id, { stock: Math.max(0, Number(p.stock || 0) + Number(add || 0)) });
  };

  const setWhatsapp = async (input) => {
    const next = formatWhatsapp(input);
    if (next.whatsapp.length < 12) return { ok: false, error: 'Enter a valid 10-digit mobile number.' };
    localStorage.setItem(K.whatsapp, next.whatsapp);
    setWhatsappState(next.whatsapp);
    if (!scriptUrl) {
      return { ok: true, warning: 'WhatsApp updated on this browser. Connect the Google Sheet so every visitor sees it.' };
    }
    try {
      const password = sessionStorage.getItem('rks_admin_pw') || '';
      const data = await postAction(scriptUrl, 'whatsapp', { password, whatsapp: next.whatsapp });
      if (data && data.ok === false) return { ok: true, warning: 'Updated on this website. Google Sheet rejected the change: ' + (data.error || 'unknown') };
    } catch {
      return { ok: true, warning: 'Updated on this website. Google Sheet could not be updated.' };
    }
    return { ok: true };
  };

  const saveEnquiry = async (enquiry) => {
    if (scriptUrl) {
      try { await postAction(scriptUrl, 'enquiry', enquiry); } catch { /* ignore */ }
    }
    return { ok: true };
  };

  const value = {
    products: storefrontProducts,
    allProducts,
    liveLoaded,
    refreshCatalog,
    categories: resolvedCategories,
    rawCategories: categoryRows,
    heroSlides,
    reviews: localReviews,
    storeSettings,
    cart,
    cartOpen,
    cartCount,
    cartTotal,
    mobileDrawerOpen,
    setMobileDrawerOpen,
    modals,
    openModal,
    closeModal,
    selectedProduct,
    galleryIndex,
    setGalleryIndex,
    lastCreatedOrder,
    viewingOrder,
    setViewingOrder,
    activeCategory,
    activePriceTier,
    searchQuery,
    setSearchQuery,
    priceTiers,
    filteredProducts,
    filterStatusText,
    filterCategory: (cat) => setActiveCategory(cat || 'all'),
    setPriceTier: setActivePriceTier,
    setActiveCategory,
    resetFilters: () => {
      setActiveCategory('all');
      setActivePriceTier('all');
      setSearchQuery('');
    },
    openCart,
    closeCart,
    setCartOpen,
    addToCartDirect,
    updateCartQty,
    openProductDetail,
    openWhatsAppInquiry,
    orderCartOnWhatsApp,
    placeOrderStart,
    placeOrder,
    handleCheckoutSubmit,
    sendWhatsAppReceipt,
    openWhatsAppVideoCall,
    lookupCustomerOrders,
    handleReviewSubmit,
    handleReviewMediaUpload,
    handleAdminLogin,
    logoutAdmin: logout,
    adminOrders: orders,
    orders,
    fetchAdminOrders: syncOrders,
    confirmOrder,
    finishDelivery,
    saveProduct: async (payload) => (payload.id ? updateProduct(payload.id, payload) : addProduct(payload)),
    restockProduct,
    deleteProduct,
    addProduct,
    updateProduct,
    editingHeroSlide: null,
    setEditingHeroSlide: () => {},
    handleHeroSlideSave: async (payload) => {
      const next = payload.editId
        ? heroSlides.map((s) => (s.id === payload.editId ? { ...s, ...payload } : s))
        : [{ id: `h-${Date.now()}`, image_url: payload.image_url, label: payload.label, link: payload.link || '/shop' }, ...heroSlides];
      setHeroSlides(next);
      await saveShop({ hero: next });
    },
    deleteHeroSlide: async (id) => {
      const next = heroSlides.filter((s) => s.id !== id);
      setHeroSlides(next);
      await saveShop({ hero: next });
    },
    editingProduct: null,
    setEditingProduct: () => {},
    saveSettings: async (payload) => {
      if (payload.whatsapp_number) await setWhatsapp(payload.whatsapp_number);
      return saveShop({
        hours: payload.shop_hours,
        logo: payload.logo_url,
        instagram: payload.instagram_url,
        youtube: payload.youtube_url,
        maps: payload.maps_url,
      });
    },
    saveCategory: async (payload) => {
      const password = sessionStorage.getItem('rks_admin_pw') || '';
      if (!password) {
        return { ok: false, error: 'Admin session expired. Please log in again.' };
      }
      const row = {
        id: payload.id || payload.slug || slugify(payload.title),
        slug: payload.slug || slugify(payload.title),
        title: String(payload.title || '').trim(),
        short: String(payload.short || payload.title || '').trim(),
        cta: String(payload.cta || 'SHOP →').trim(),
        mode: payload.mode === 'manual' ? 'manual' : 'auto',
        image_url: String(payload.image_url || '').trim(),
      };
      if (!row.title || !row.slug) {
        return { ok: false, error: 'Category title is required.' };
      }
      if (row.image_url.startsWith('data:')) {
        return { ok: false, error: 'Upload the category image first.' };
      }
      let live;
      try {
        live = await saveLiveCategory(password, row);
      } catch {
        return { ok: false, error: 'Could not reach the backend server to save this category.' };
      }
      if (!live?.ok) {
        if (live?.httpStatus === 401) logout();
        return { ok: false, error: live?.error || 'Could not save category changes.' };
      }
      if (Array.isArray(live.categories)) {
        setCategoryRows(live.categories);
      }
      if (scriptUrl) {
        try {
          await postAction(scriptUrl, 'shop', { password, categories: live.categories || categoryRows });
        } catch {
          /* live DB already saved */
        }
      }
      return { ok: true, categories: live.categories, category: live.category };
    },
    deleteCategory: async (id) => {
      const next = categoryRows.filter((c) => c.id !== id);
      setCategoryRows(next);
      return saveShop({ categories: next });
    },
    fetchCategories: refreshCatalog,
    fetchProducts: refreshCatalog,
    fetchHero: async () => {},
    fetchReviews: async () => {},
    uploadFile: saveProductPhoto,
    saveProductPhoto,
    saveCategoryPhoto,
    activeReviewIndex,
    triggerStackNext: () => setActiveReviewIndex((prev) => (localReviews.length ? (prev + 1) % localReviews.length : 0)),
    isAdmin: authed,
    authed,
    login,
    logout,
    changePassword,
    passwordMatches,
    scriptUrl,
    setScriptUrl,
    sheetNote,
    toast,
    showToast,
    whatsapp: phone.whatsapp,
    whatsappDisplay: phone.whatsappDisplay,
    setWhatsapp,
    addresses,
    social,
    email,
    hours,
    saveShop,
    saveEnquiry,
    syncOrders,
    updateStatus,
    deleteOrder,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within StoreProvider');
  return ctx;
}
