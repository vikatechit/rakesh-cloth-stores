import { put } from '@vercel/blob';
import { extractAdminPassword, json, passwordOk, readCatalog } from './_store.js';

export const config = {
  api: { bodyParser: { sizeLimit: '4mb' } },
};

const ALLOWED_MIME = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const MAX_BYTES = 4 * 1024 * 1024;

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return json(res, 200, { ok: true });
  if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Method not allowed' });

  try {
    const body = req.body || {};
    const catalog = await readCatalog();
    if (!passwordOk(extractAdminPassword(req, body), catalog)) {
      return json(res, 401, { ok: false, error: 'Unauthorized' });
    }

    const mime = String(body.mime || 'image/jpeg').toLowerCase().trim();
    const ext = ALLOWED_MIME[mime];
    if (!ext) {
      return json(res, 400, { ok: false, error: 'Supported formats: JPG, JPEG, PNG, and WEBP.' });
    }

    const raw = String(body.data || '').replace(/^data:image\/[^;]+;base64,/, '');
    if (!raw) return json(res, 400, { ok: false, error: 'No photo data' });

    const bytes = Buffer.from(raw, 'base64');
    if (!bytes.length) return json(res, 400, { ok: false, error: 'This photo could not be saved.' });
    if (bytes.length > MAX_BYTES) {
      return json(res, 400, { ok: false, error: 'Image is too large (max 4 MB).' });
    }

    const folder = body.folder === 'categories' ? 'categories' : 'photos';
    const safeName = String(body.name || 'image')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'image';
    const pathname = `${folder}/${Date.now()}-${safeName.replace(/\.[^.]+$/, '')}.${ext}`;

    const blob = await put(pathname, bytes, {
      access: 'public',
      addRandomSuffix: true,
      contentType: mime,
    });

    return json(res, 200, { ok: true, url: blob.url });
  } catch (err) {
    return json(res, 500, { ok: false, error: 'Could not save this photo on the live website.' });
  }
}
