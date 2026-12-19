import {
  constantTimeEqualHex,
  jsonResponse,
  readJsonLimited,
  sha256Hex,
  validateSafeHttpUrl
} from '../../_lib/security.js';

async function loadRecordWithAnalytics(db, row) {
  const dailyRes = await db.prepare(
    'SELECT day, count FROM dynamic_daily_stats WHERE qr_id = ? ORDER BY day DESC LIMIT 30'
  ).bind(row.id).all();

  const recentRes = await db.prepare(
    'SELECT ts, device FROM dynamic_recent_scans WHERE qr_id = ? ORDER BY ts DESC, id DESC LIMIT 30'
  ).bind(row.id).all();

  const dailyStats = {};
  for (const r of (dailyRes.results || [])) {
    dailyStats[r.day] = Number(r.count || 0);
  }
  const recentScans = (recentRes.results || []).map(r => ({
    ts: Number(r.ts),
    device: String(r.device || 'Other')
  }));

  return {
    id: row.id,
    name: row.name,
    destinationUrl: row.destination_url,
    enabled: row.enabled === 1,
    scanCount: Number(row.scan_count || 0),
    dailyStats,
    recentScans,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at)
  };
}

async function authorizeRecord(request, env, id) {
  if (!env || !env.DB) {
    return { error: jsonResponse({ ok: false, error: 'D1 database binding (DB) is not configured.' }, 503) };
  }
  if (!/^[A-Za-z0-9_-]{6,32}$/.test(String(id || ''))) {
    return { error: jsonResponse({ ok: false, error: 'Not found.' }, 404) };
  }
  const row = await env.DB.prepare(
    'SELECT id, manage_token_hash, name, destination_url, enabled, scan_count, created_at, updated_at FROM dynamic_qrs WHERE id = ?'
  ).bind(id).first();

  if (!row) return { error: jsonResponse({ ok: false, error: 'Dynamic QR not found.' }, 404) };

  const token = request.headers.get('x-manage-token') || '';
  if (!token) return { error: jsonResponse({ ok: false, error: 'Invalid or missing management token.' }, 403) };

  const tokenHash = await sha256Hex(token);
  if (!constantTimeEqualHex(tokenHash, row.manage_token_hash)) {
    return { error: jsonResponse({ ok: false, error: 'Invalid or missing management token.' }, 403) };
  }
  return { row };
}

export async function onRequestGet({ request, env, params }) {
  const auth = await authorizeRecord(request, env, params.id);
  if (auth.error) return auth.error;
  return jsonResponse({ ok: true, record: await loadRecordWithAnalytics(env.DB, auth.row) });
}

export async function onRequestPatch({ request, env, params }) {
  const auth = await authorizeRecord(request, env, params.id);
  if (auth.error) return auth.error;

  let data;
  try {
    data = await readJsonLimited(request);
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON.' }, 400);
  }

  let nextDest = auth.row.destination_url;
  let nextName = auth.row.name;
  let nextEnabled = auth.row.enabled;

  if (data.destinationUrl !== undefined) {
    const dest = validateSafeHttpUrl(data.destinationUrl);
    if (!dest) return jsonResponse({ ok: false, error: 'Destination must be a valid HTTP or HTTPS URL.' }, 400);
    nextDest = dest;
  }
  if (data.name !== undefined) {
    const n = String(data.name).trim().slice(0, 60);
    if (n) nextName = n;
  }
  if (data.enabled !== undefined) {
    nextEnabled = data.enabled ? 1 : 0;
  }

  const now = Date.now();
  await env.DB.prepare(
    'UPDATE dynamic_qrs SET name = ?, destination_url = ?, enabled = ?, updated_at = ? WHERE id = ?'
  ).bind(nextName, nextDest, nextEnabled, now, auth.row.id).run();

  const updatedRow = { ...auth.row, name: nextName, destination_url: nextDest, enabled: nextEnabled, updated_at: now };
  return jsonResponse({ ok: true, record: await loadRecordWithAnalytics(env.DB, updatedRow) });
}

export async function onRequestDelete({ request, env, params }) {
  const auth = await authorizeRecord(request, env, params.id);
  if (auth.error) return auth.error;

  await env.DB.batch([
    env.DB.prepare('DELETE FROM dynamic_daily_stats WHERE qr_id = ?').bind(auth.row.id),
    env.DB.prepare('DELETE FROM dynamic_recent_scans WHERE qr_id = ?').bind(auth.row.id),
    env.DB.prepare('DELETE FROM dynamic_qrs WHERE id = ?').bind(auth.row.id)
  ]);

  return jsonResponse({ ok: true });
}
