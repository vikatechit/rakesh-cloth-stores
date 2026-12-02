import { useEffect, useMemo, useState } from 'react';
import { CATEGORY_FALLBACK_IMAGE } from '../data/brand';
import { useStore } from '../context/Store';
import FileUploadZone from './FileUploadZone';

const CATEGORY_ACCEPT = 'image/jpeg,image/jpg,image/png,image/webp,.jpg,.jpeg,.png,.webp';

function resolveDraftPreview(cat, draft, products) {
  const mode = draft?.mode === 'manual' ? 'manual' : 'auto';
  const manualUrl = String(draft?.image_url || '').trim();
  if (mode === 'manual') {
    if (manualUrl) {
      return { src: manualUrl, isFallback: false, label: 'Manual cover image' };
    }
    return { src: CATEGORY_FALLBACK_IMAGE, isFallback: true, label: 'Branded fallback (no manual image set)' };
  }
  const match = (products || []).find((p) => {
    if (!p || p.available === 'NO' || p.category !== cat.slug) return false;
    const img = String(p.images?.[0] || p.image_url || p.img || '').trim();
    return Boolean(img) && img !== CATEGORY_FALLBACK_IMAGE && !/images\.unsplash\.com/i.test(img);
  });
  if (match) {
    const img = String(match.images?.[0] || match.image_url || match.img).trim();
    return { src: img, isFallback: false, label: `Automatic (from "${match.name}")` };
  }
  return { src: CATEGORY_FALLBACK_IMAGE, isFallback: true, label: 'Branded fallback (no products in category yet)' };
}

export default function CategoryManager({ onNotice, onError }) {
  const store = useStore();
  const [drafts, setDrafts] = useState({});
  const [uploadingSlug, setUploadingSlug] = useState('');
  const [savingSlug, setSavingSlug] = useState('');
  const [pickingFor, setPickingFor] = useState(null);

  useEffect(() => {
    setDrafts((prev) => {
      const next = {};
      for (const cat of store.categories) {
        next[cat.slug] = prev[cat.slug] || {
          mode: cat.mode === 'manual' ? 'manual' : 'auto',
          image_url: cat.image_url || '',
        };
      }
      return next;
    });
  }, [store.categories]);

  const syncDraftFromSaved = (cat) => {
    setDrafts((prev) => ({
      ...prev,
      [cat.slug]: {
        mode: cat.mode === 'manual' ? 'manual' : 'auto',
        image_url: cat.image_url || '',
      },
    }));
  };

  useEffect(() => {
    for (const cat of store.categories) {
      if (!savingSlug && !uploadingSlug) {
        syncDraftFromSaved(cat);
      }
    }
  }, [store.rawCategories]);

  const categoryProducts = useMemo(() => {
    if (!pickingFor) return [];
    return (store.allProducts || []).filter((p) => {
      if (!p || p.available === 'NO' || p.category !== pickingFor.slug) return false;
      const imgs = Array.isArray(p.images) && p.images.length ? p.images : (p.image_url ? [p.image_url] : []);
      return imgs.some((u) => u && u !== CATEGORY_FALLBACK_IMAGE);
    });
  }, [pickingFor, store.allProducts]);

  const setCategoryDraft = (slug, patch) => {
    setDrafts((prev) => ({
      ...prev,
      [slug]: { ...(prev[slug] || { mode: 'auto', image_url: '' }), ...patch },
    }));
  };

  return (
    <div className="rks-panel">
      <h2>Category Management</h2>
      <p className="muted" style={{ marginBottom: 18 }}>
        Manage the cover image for every category in SHOP BY CATEGORY. Use <strong>Automatic</strong> to always show the first image of the latest active product in that category, or <strong>Manual</strong> to upload a custom cover image or choose from that category&apos;s products.
      </p>

      <div className="category-mgmt-grid">
        {store.categories.map((cat) => {
          const draft = drafts[cat.slug] || { mode: cat.mode === 'manual' ? 'manual' : 'auto', image_url: cat.image_url || '' };
          const preview = resolveDraftPreview(cat, draft, store.allProducts);
          const dirty =
            draft.mode !== (cat.mode === 'manual' ? 'manual' : 'auto') ||
            String(draft.image_url || '') !== String(cat.image_url || '');
          const isBusy = uploadingSlug === cat.slug || savingSlug === cat.slug;

          return (
            <article className="admin-category-editor" key={cat.id} data-category-card={cat.slug}>
              <div className={`cat-preview-frame${preview.isFallback ? ' is-fallback' : ''}`}>
                <img src={preview.src} alt={cat.title} referrerPolicy="no-referrer" />
              </div>

              <div className="cat-editor-body">
                <div className="cat-editor-head">
                  <div>
                    <p className="rks-kicker" style={{ marginBottom: 2 }}>CATEGORY</p>
                    <h3 style={{ margin: 0, color: '#fff', fontFamily: 'var(--font-serif)', fontSize: 18 }}>
                      {cat.title}
                    </h3>
                  </div>
                  <span className={`cat-mode-pill${draft.mode === 'manual' ? ' is-manual' : ' is-auto'}`}>
                    {draft.mode === 'manual' ? 'Manual' : 'Automatic'}
                  </span>
                </div>

                <p className="muted" style={{ fontSize: 12.5, margin: '6px 0 12px' }}>
                  Current Image: <strong>{preview.label}</strong>
                </p>

                <div className="cat-mode-toggle" role="group" aria-label={`Image mode for ${cat.title}`}>
                  <button
                    type="button"
                    className={`pill-btn${draft.mode === 'auto' ? ' active' : ''}`}
                    onClick={() => setCategoryDraft(cat.slug, { mode: 'auto' })}
                    disabled={isBusy}
                  >
                    Automatic (from products)
                  </button>
                  <button
                    type="button"
                    className={`pill-btn${draft.mode === 'manual' ? ' active' : ''}`}
                    onClick={() => setCategoryDraft(cat.slug, { mode: 'manual' })}
                    disabled={isBusy}
                  >
                    Manual (custom image)
                  </button>
                </div>

                <div className="btn-row" style={{ marginTop: 12 }}>
                  <FileUploadZone
                    className="outline-gold-btn ios-file-btn"
                    accept={CATEGORY_ACCEPT}
                    onFiles={async (files) => {
                      const file = files[0];
                      if (!file) return;
                      setUploadingSlug(cat.slug);
                      onError('');
                      onNotice('');
                      const res = await store.saveCategoryPhoto(file);
                      setUploadingSlug('');
                      if (!res.ok) {
                        onError(res.error || 'Could not upload category image.');
                        return;
                      }
                      setCategoryDraft(cat.slug, { mode: 'manual', image_url: res.url });
                      onNotice(`Uploaded image for ${cat.title}. Click Save Changes to publish it.`);
                    }}
                  >
                    {uploadingSlug === cat.slug ? 'Uploading…' : 'Upload New Image'}
                  </FileUploadZone>

                  <button
                    type="button"
                    className="outline-gold-btn"
                    disabled={isBusy}
                    onClick={() => {
                      onError('');
                      setPickingFor(cat);
                    }}
                  >
                    Choose From Products
                  </button>

                  <button
                    type="button"
                    className="outline-gold-btn"
                    style={{ borderColor: 'rgba(252, 165, 165, 0.5)', color: '#fca5a5' }}
                    disabled={isBusy}
                    onClick={() => {
                      setCategoryDraft(cat.slug, { mode: 'manual', image_url: '' });
                      onNotice(`Cleared custom image for ${cat.title}. Click Save Changes to apply branded fallback, or switch to Automatic.`);
                    }}
                  >
                    Remove Image
                  </button>

                  <button
                    type="button"
                    className="gold-luxury-btn"
                    disabled={isBusy}
                    onClick={async () => {
                      setSavingSlug(cat.slug);
                      onError('');
                      onNotice('');
                      const result = await store.saveCategory({
                        id: cat.id,
                        slug: cat.slug,
                        title: cat.title,
                        short: cat.short,
                        cta: cat.cta,
                        mode: draft.mode,
                        image_url: draft.image_url,
                      });
                      setSavingSlug('');
                      if (!result.ok) {
                        onError(result.error || `Could not save ${cat.title}.`);
                        return;
                      }
                      onNotice(`Saved ${cat.title} (${draft.mode === 'manual' ? 'Manual' : 'Automatic'} mode).${dirty ? '' : ''}`);
                    }}
                  >
                    {savingSlug === cat.slug ? 'Saving…' : 'Save Changes'}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {pickingFor && (
        <div className="modal-overlay active" onClick={() => setPickingFor(null)}>
          <div className="modal-card modal-md" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="modal-close-icon" onClick={() => setPickingFor(null)} aria-label="Close product image picker">✕</button>
            <p className="rks-kicker">Choose From Products</p>
            <h2 style={{ fontFamily: 'var(--font-display)', color: 'var(--gold-400)', marginBottom: 10 }}>
              {pickingFor.title}
            </h2>
            {!categoryProducts.length ? (
              <p className="muted" style={{ marginTop: 12 }}>
                No active products with images found in <strong>{pickingFor.title}</strong> yet. Add a product in Catalogue or use <strong>Upload New Image</strong>.
              </p>
            ) : (
              <div className="cat-product-picker-grid">
                {categoryProducts.map((p) => {
                  const imgs = (Array.isArray(p.images) && p.images.length ? p.images : [p.image_url])
                    .filter((u) => u && u !== CATEGORY_FALLBACK_IMAGE);
                  return imgs.map((url, idx) => (
                    <button
                      type="button"
                      key={`${p.id}-${idx}`}
                      className="cat-product-pick-card"
                      onClick={() => {
                        setCategoryDraft(pickingFor.slug, { mode: 'manual', image_url: url });
                        onNotice(`Selected image from "${p.name}" for ${pickingFor.title}. Click Save Changes to publish.`);
                        setPickingFor(null);
                      }}
                    >
                      <img src={url} alt={`${p.name} image ${idx + 1}`} loading="lazy" referrerPolicy="no-referrer" />
                      <span>{p.name}{imgs.length > 1 ? ` (#${idx + 1})` : ''}</span>
                    </button>
                  ));
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
