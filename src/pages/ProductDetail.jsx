import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import Seo from '../components/Seo';
import ProductImageSlider from '../components/ProductImageSlider';
import { useStore } from '../context/Store';
import { fetchLiveProduct } from '../lib/live';
import { money } from '../lib/format';

export default function ProductDetail() {
  const { id } = useParams();
  const { allProducts, liveLoaded, addToCartDirect, openWhatsAppInquiry, refreshCatalog } = useStore();
  const [status, setStatus] = useState('loading');
  const [product, setProduct] = useState(null);

  useEffect(() => {
    let cancel = false;
    setStatus('loading');
    fetchLiveProduct(id)
      .then((res) => {
        if (cancel) return;
        if (res?.ok && res.product && res.product.available !== 'NO') {
          setProduct(res.product);
          setStatus('found');
        } else {
          setProduct(null);
          setStatus('unavailable');
        }
      })
      .catch(() => {
        if (cancel) return;
        const local = allProducts.find((p) => p.id === id || (p.sku && p.sku.toLowerCase() === String(id).toLowerCase()));
        if (local && local.available !== 'NO') {
          setProduct(local);
          setStatus('found');
        } else {
          setProduct(null);
          setStatus('unavailable');
        }
      });
    return () => { cancel = true; };
  }, [id]);

  useEffect(() => {
    if (!liveLoaded || status !== 'found') return;
    const active = allProducts.find((p) => p.id === id || (p.sku && p.sku.toLowerCase() === String(id).toLowerCase()));
    if (!active || active.available === 'NO') {
      setProduct(null);
      setStatus('unavailable');
    } else {
      setProduct(active);
    }
  }, [allProducts, liveLoaded, id, status]);

  if (status === 'loading') {
    return (
      <section className="section-container page-pad">
        <Seo title="Loading Product | Rakesh Cloth Stores" description="Loading boutique piece details." noindex />
        <div className="rks-panel" style={{ maxWidth: 640, margin: '40px auto', textAlign: 'center' }}>
          <p className="muted">Checking live catalogue availability…</p>
        </div>
      </section>
    );
  }

  if (status === 'unavailable' || !product) {
    return (
      <section className="section-container page-pad">
        <Seo title="Product Unavailable | Rakesh Cloth Stores" description="This product is no longer available." noindex />
        <div className="rks-panel" style={{ maxWidth: 640, margin: '40px auto', textAlign: 'center' }}>
          <p className="rks-kicker">404 • Unavailable</p>
          <h1 style={{ fontFamily: 'var(--font-display)', color: 'var(--gold-400)', marginBottom: 12 }}>
            Product No Longer Available
          </h1>
          <p className="muted" style={{ marginBottom: 20 }}>
            This item has been removed from our active catalogue and cannot be purchased.
          </p>
          <div className="btn-row" style={{ justifyContent: 'center' }}>
            <Link to="/shop" className="gold-luxury-btn" onClick={() => refreshCatalog()}>
              Browse Active Collection
            </Link>
            <Link to="/" className="outline-gold-btn">
              Back to Home
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const outOfStock = Number(product.stock || 0) <= 0;
  const gallery = product.images?.length ? product.images : (product.image_url || product.img ? [product.image_url || product.img] : []);

  return (
    <section className="section-container page-pad">
      <Seo
        title={`${product.name} | Rakesh Cloth Stores`}
        description={product.description || 'Premium ethnic wear from Rakesh Cloth Stores.'}
      />
      <div style={{ marginBottom: 16 }}>
        <Link to="/shop" className="outline-gold-btn" style={{ display: 'inline-block', padding: '8px 16px', fontSize: 12 }}>
          ← Back to Shop
        </Link>
      </div>
      <div className="rks-panel">
        <div className="product-modal-body">
          <ProductImageSlider images={gallery} alt={product.name} resetKey={product.id} />
          <div className="product-modal-info">
            <span className="product-category-tag">{product.category}</span>
            <h2>{product.name}</h2>
            {product.sku ? <p className="muted" style={{ fontSize: 12, marginBottom: 8 }}>SKU: {product.sku} • ID: {product.id}</p> : null}
            <div className="product-modal-price">{money(product.price)}</div>
            <p style={{ fontSize: 14, color: 'var(--cream-200)', marginBottom: 16, lineHeight: 1.6 }}>
              {product.description || 'Premium ethnic wear from Rakesh Cloth Stores, Kurmannapalem.'}
            </p>
            <ul className="product-specs-list">
              <li><strong>Fabric:</strong> {product.fabric || 'Boutique selected'}</li>
              <li><strong>Stock:</strong> {outOfStock ? 'Sold out' : `${product.stock} available`}</li>
              <li><strong>Vizag delivery:</strong> Often within 1 day</li>
              <li><strong>WhatsApp video:</strong> Unlocks after the store confirms your order</li>
            </ul>
            <div style={{ display: 'flex', gap: 12, flexDirection: 'column' }}>
              <button className="gold-luxury-btn btn-full" onClick={() => addToCartDirect(product.id)} disabled={outOfStock}>
                {outOfStock ? 'SOLD OUT' : 'ADD TO BAG +'}
              </button>
              <button
                className="outline-gold-btn btn-full"
                onClick={() => openWhatsAppInquiry(`Hello Rakesh Cloth Stores, I would like to inquire about ${product.name} (${money(product.price)}).`)}
              >
                INQUIRE ON WHATSAPP
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
