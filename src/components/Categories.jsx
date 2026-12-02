import { useNavigate } from 'react-router-dom';
import { CATEGORY_FALLBACK_IMAGE } from '../data/brand';
import { useStore } from '../context/Store';

export default function Categories() {
  const { categories, setActiveCategory } = useStore();
  const navigate = useNavigate();

  return (
    <section className="section-container" id="categories">
      <div className="section-title-block">
        <h2 className="section-heading">SHOP BY CATEGORY</h2>
        <div className="section-decorative-divider">◆ ─── ❖ ─── ◆</div>
        <p className="section-subheading">Designer sarees, pattu silks, lehengas, suiting and shirting from Kurmannapalem.</p>
      </div>
      <div className="category-cards-grid rks-category-grid">
        {categories.map((cat) => {
          const src = cat.displayImage || CATEGORY_FALLBACK_IMAGE;
          const isFallback = Boolean(cat.isFallback || src === CATEGORY_FALLBACK_IMAGE);
          return (
            <button
              type="button"
              key={cat.id}
              className="category-card"
              data-category-slug={cat.slug}
              data-image-source={cat.imageSource || (isFallback ? 'fallback' : 'manual')}
              onClick={() => {
                setActiveCategory(cat.slug);
                navigate(`/shop/${cat.slug}`);
              }}
            >
              <div className={`category-img-holder${isFallback ? ' is-fallback' : ''}`}>
                <img
                  src={src}
                  alt={`${cat.title} Collection`}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    if (e.currentTarget.dataset.fallbackApplied) return;
                    e.currentTarget.dataset.fallbackApplied = '1';
                    e.currentTarget.src = CATEGORY_FALLBACK_IMAGE;
                    e.currentTarget.parentElement?.classList.add('is-fallback');
                  }}
                />
                <div className="category-overlay-gradient" />
              </div>
              <div className="category-content-tag">
                <h3>{cat.title}</h3>
                <span className="category-cta-link">{cat.cta}</span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
