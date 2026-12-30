import { put, list, del, get } from '@vercel/blob';
import { ITEMS_70 } from '../public/items.js';
import { buildCoderLongCsv, buildCoderConsensusCsv } from '../lib/csv.mjs';

const BLOB_PREFIX = 'stage2-coder-submissions/';

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.length > 0) return JSON.parse(req.body);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

async function listAllSubmissions() {
  const blobs = [];
  let cursor;
  do {
    const page = await list({ prefix: BLOB_PREFIX, cursor, limit: 1000 });
    blobs.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);

  const records = await Promise.all(
    blobs.map(async (b) => {
      try {
        const result = await get(b.pathname, { access: 'private' });
        if (!result || result.statusCode !== 200) return null;
        return JSON.parse(await new Response(result.stream).text());
      } catch {
        return null;
      }
    })
  );

  const byId = new Map();
  for (const rec of records) {
    if (rec?.id) byId.set(rec.id, rec);
  }
  return [...byId.values()].sort((a, b) => String(a.submitted_at || '').localeCompare(String(b.submitted_at || '')));
}

export default async function handler(req, res) {
  const url = new URL(req.url || '/', `https://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      service: 'a5-value-coder',
      items: ITEMS_70.length,
      storage: process.env.BLOB_READ_WRITE_TOKEN ? 'vercel-blob-private' : 'unconfigured'
    });
  }

  if (pathname === '/api/responses' && req.method === 'GET') {
    try {
      const records = await listAllSubmissions();
      return sendJson(res, 200, { ok: true, records });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/submit' && req.method === 'POST') {
    try {
      const payload = await readBody(req);
      const safeId = String(payload.id || `CD-${Date.now().toString(36).toUpperCase()}`).replace(/[^A-Za-z0-9_-]/g, '');
      const record = {
        ...payload,
        id: safeId,
        submitted_at: payload.submitted_at || new Date().toISOString()
      };
      await put(`${BLOB_PREFIX}${safeId}.json`, JSON.stringify(record), {
        access: 'private',
        contentType: 'application/json; charset=utf-8',
        addRandomSuffix: false,
        allowOverwrite: true
      });
      return sendJson(res, 201, { ok: true, record });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (pathname.startsWith('/api/responses/') && req.method === 'DELETE') {
    try {
      const id = pathname.slice('/api/responses/'.length).replace(/[^A-Za-z0-9_-]/g, '');
      const targetPath = `${BLOB_PREFIX}${id}.json`;
      const page = await list({ prefix: targetPath, limit: 10 });
      const urls = page.blobs.filter((b) => b.pathname === targetPath).map((b) => b.url);
      if (urls.length) await del(urls);
      return sendJson(res, 200, { ok: true, deleted: urls.length });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/export-long.csv' && req.method === 'GET') {
    try {
      const csv = buildCoderLongCsv(await listAllSubmissions(), ITEMS_70);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="a5-1-coder-long.csv"');
      res.setHeader('Cache-Control', 'no-store');
      return res.end(csv);
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/export-consensus.csv' && req.method === 'GET') {
    try {
      const csv = buildCoderConsensusCsv(await listAllSubmissions(), ITEMS_70);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="a5-1-coder-consensus.csv"');
      res.setHeader('Cache-Control', 'no-store');
      return res.end(csv);
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  return sendJson(res, 404, { ok: false, error: 'Not found' });
}
