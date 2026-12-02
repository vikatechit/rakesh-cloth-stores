import { useState } from 'react';
import FileUploadZone from './FileUploadZone';
import { PHOTO_ACCEPT } from '../lib/image';

export default function PhotoPicker({
  images,
  onChangeImages,
  onPickFiles,
  value,
  onChange,
  onPickFile,
  busy = false,
  busyText = '',
  hint = 'Select one or multiple photos from your computer or phone gallery, take camera photos, or add image URLs. Drag/use arrows to reorder; #1 is the primary listing image.',
}) {
  const [urlInput, setUrlInput] = useState('');
  const multiMode = Array.isArray(images) && typeof onChangeImages === 'function';
  const list = multiMode ? images.filter(Boolean) : (value ? [value] : []);

  const updateList = (next) => {
    const seen = new Set();
    const unique = next.map((u) => String(u || '').trim()).filter((u) => {
      if (!u || seen.has(u)) return false;
      seen.add(u);
      return true;
    });
    if (multiMode) onChangeImages(unique);
    else if (onChange) onChange(unique[0] || '');
  };

  const moveItem = (from, to) => {
    if (to < 0 || to >= list.length || from === to) return;
    const next = [...list];
    const [picked] = next.splice(from, 1);
    next.splice(to, 0, picked);
    updateList(next);
  };

  const makePrimary = (idx) => {
    if (idx <= 0 || idx >= list.length) return;
    const next = [...list];
    const [picked] = next.splice(idx, 1);
    next.unshift(picked);
    updateList(next);
  };

  const removeItem = (idx) => {
    updateList(list.filter((_, i) => i !== idx));
  };

  const addUrl = () => {
    const clean = urlInput.trim();
    if (!clean) return;
    updateList([...list, clean]);
    setUrlInput('');
  };

  const handleFiles = async (files) => {
    if (!files?.length) return;
    if (onPickFiles) await onPickFiles(files);
    else if (onPickFile) {
      for (const f of files) await onPickFile(f);
    }
  };

  return (
    <div className="photo-picker">
      {list.length ? (
        <div className="multi-photo-grid">
          {list.map((src, idx) => (
            <div className={`multi-photo-card${idx === 0 ? ' is-primary' : ''}`} key={`${src}-${idx}`}>
              <div className="multi-photo-thumb">
                <img src={src} alt={`Product image ${idx + 1}`} loading="lazy" referrerPolicy="no-referrer" />
                <span className="multi-photo-badge">
                  {idx === 0 ? '★ Primary' : `#${idx + 1}`}
                </span>
              </div>
              <div className="multi-photo-controls">
                {idx > 0 ? (
                  <button type="button" className="text-btn" onClick={() => makePrimary(idx)} disabled={busy}>
                    Primary
                  </button>
                ) : null}
                {idx > 0 ? (
                  <button type="button" className="text-btn" aria-label={`Move image ${idx + 1} left`} onClick={() => moveItem(idx, idx - 1)} disabled={busy}>
                    ←
                  </button>
                ) : null}
                {idx < list.length - 1 ? (
                  <button type="button" className="text-btn" aria-label={`Move image ${idx + 1} right`} onClick={() => moveItem(idx, idx + 1)} disabled={busy}>
                    →
                  </button>
                ) : null}
                <button
                  type="button"
                  className="text-btn"
                  style={{ color: '#fca5a5' }}
                  aria-label={`Remove image ${idx + 1}`}
                  onClick={() => removeItem(idx)}
                  disabled={busy}
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="photo-picker-empty">Product images will appear here (upload 1 or multiple photos)</div>
      )}

      <div className="photo-picker-actions">
        <FileUploadZone
          className="outline-gold-btn ios-file-btn"
          accept={PHOTO_ACCEPT}
          capture="environment"
          onFiles={handleFiles}
        >
          {busy ? (busyText || 'Saving…') : 'Take photo'}
        </FileUploadZone>
        <FileUploadZone
          className="outline-gold-btn ios-file-btn"
          accept={PHOTO_ACCEPT}
          multiple
          onFiles={handleFiles}
        >
          {busy ? (busyText || 'Saving…') : 'Gallery / computer (multi)'}
        </FileUploadZone>
      </div>

      <div className="photo-picker-url">
        <span>Or add image URL</span>
        <div className="pw-field">
          <input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addUrl();
              }
            }}
            placeholder="https://…"
            inputMode="url"
            disabled={busy}
          />
          <button type="button" className="outline-gold-btn" onClick={addUrl} disabled={busy || !urlInput.trim()}>
            Add URL
          </button>
        </div>
      </div>

      <p className="muted photo-picker-hint">{hint}</p>
    </div>
  );
}
