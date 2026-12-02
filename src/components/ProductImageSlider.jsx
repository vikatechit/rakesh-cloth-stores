import { useEffect, useRef, useState } from 'react';

export default function ProductImageSlider({
  images = [],
  alt = 'Product image',
  resetKey = '',
  index: controlledIndex,
  onIndexChange,
}) {
  const safeImages = (Array.isArray(images) ? images : []).map((u) => String(u || '').trim()).filter(Boolean);
  const count = safeImages.length;

  const [internalIndex, setInternalIndex] = useState(0);
  const activeIndex = controlledIndex != null ? controlledIndex : internalIndex;
  const setActiveIndex = (updater) => {
    const next = typeof updater === 'function' ? updater(activeIndex) : updater;
    const bounded = count ? ((next % count) + count) % count : 0;
    if (onIndexChange) onIndexChange(bounded);
    else setInternalIndex(bounded);
  };

  const [dragOffset, setDragOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const touchRef = useRef({ x: 0, y: 0, dx: 0, dy: 0, active: false, axis: null });
  const thumbsRef = useRef(null);

  useEffect(() => {
    if (onIndexChange) onIndexChange(0);
    else setInternalIndex(0);
    setDragOffset(0);
    setDragging(false);
  }, [resetKey]);

  useEffect(() => {
    if (count > 0 && activeIndex >= count) {
      setActiveIndex(0);
    }
  }, [count, activeIndex]);

  useEffect(() => {
    const strip = thumbsRef.current;
    if (!strip) return;
    const activeBtn = strip.children[activeIndex];
    if (!activeBtn) return;
    const targetLeft = activeBtn.offsetLeft - (strip.clientWidth - activeBtn.clientWidth) / 2;
    strip.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
  }, [activeIndex]);

  const goPrev = (e) => {
    e?.stopPropagation();
    if (count <= 1) return;
    setActiveIndex((i) => (i - 1 + count) % count);
  };

  const goNext = (e) => {
    e?.stopPropagation();
    if (count <= 1) return;
    setActiveIndex((i) => (i + 1) % count);
  };

  const handleTouchStart = (e) => {
    if (count <= 1 || e.touches.length !== 1) return;
    const t = e.touches[0];
    touchRef.current = { x: t.clientX, y: t.clientY, dx: 0, dy: 0, active: true, axis: null };
    setDragging(false);
    setDragOffset(0);
  };

  const handleTouchMove = (e) => {
    if (!touchRef.current.active || count <= 1 || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - touchRef.current.x;
    const dy = t.clientY - touchRef.current.y;
    touchRef.current.dx = dx;
    touchRef.current.dy = dy;

    if (!touchRef.current.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      touchRef.current.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    }

    if (touchRef.current.axis === 'x') {
      e.stopPropagation();
      setDragging(true);
      setDragOffset(dx);
    }
  };

  const handleTouchEnd = (e) => {
    if (!touchRef.current.active) return;
    const endTouch = e.changedTouches?.[0];
    const finalDx = endTouch ? endTouch.clientX - touchRef.current.x : touchRef.current.dx;
    const finalDy = endTouch ? endTouch.clientY - touchRef.current.y : touchRef.current.dy;
    const axis = touchRef.current.axis || (Math.abs(finalDx) >= Math.abs(finalDy) ? 'x' : 'y');

    touchRef.current = { x: 0, y: 0, dx: 0, dy: 0, active: false, axis: null };
    setDragging(false);
    setDragOffset(0);

    if (axis === 'x' && count > 1) {
      e.stopPropagation();
      if (finalDx <= -35) setActiveIndex((i) => (i + 1) % count);
      else if (finalDx >= 35) setActiveIndex((i) => (i - 1 + count) % count);
    }
  };

  const handleKeyDown = (e) => {
    if (count <= 1) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      goPrev();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      goNext();
    }
  };

  if (!count) return null;

  return (
    <div
      className="product-modal-gallery rks-slider"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      aria-roledescription="carousel"
      aria-label={`${alt} image gallery`}
    >
      <div
        className="rks-slider-viewport"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        <div
          className={`rks-slider-track${dragging ? ' is-dragging' : ''}`}
          style={{
            transform: `translate3d(calc(-${activeIndex * 100}% + ${dragOffset}px), 0, 0)`,
          }}
        >
          {safeImages.map((src, i) => (
            <div className="rks-slider-slide" key={`${resetKey}-${src}-${i}`}>
              <img
                src={src}
                alt={count > 1 ? `${alt} — view ${i + 1} of ${count}` : alt}
                loading={i === 0 ? 'eager' : 'lazy'}
                draggable={false}
                referrerPolicy="no-referrer"
              />
            </div>
          ))}
        </div>

        {count > 1 ? (
          <>
            <button
              type="button"
              className="rks-slider-arrow rks-slider-prev"
              onClick={goPrev}
              aria-label="Previous image"
            >
              ‹
            </button>
            <button
              type="button"
              className="rks-slider-arrow rks-slider-next"
              onClick={goNext}
              aria-label="Next image"
            >
              ›
            </button>
            <div className="rks-slider-counter" aria-live="polite">
              {activeIndex + 1} / {count}
            </div>
          </>
        ) : null}
      </div>

      {count > 1 ? (
        <div className="rks-thumbs" ref={thumbsRef} role="tablist" aria-label="Product image thumbnails">
          {safeImages.map((src, i) => (
            <button
              type="button"
              key={`${resetKey}-thumb-${src}-${i}`}
              className={i === activeIndex ? 'active' : ''}
              onClick={() => setActiveIndex(i)}
              aria-label={`View image ${i + 1} of ${count}`}
              aria-selected={i === activeIndex}
              role="tab"
            >
              <img src={src} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
