import { getTrustedClientIp, isRateLimited, validateSafeHttpUrl } from '../_lib/security.js';

export async function onRequestGet({ request, env, params }) {
  const id = String(params.id || '').replace(/\/$/, '');
  if (!/^[A-Za-z0-9_-]{6,32}$/.test(id)) {
    return new Response('Not Found', { status: 404 });
  }
  if (!env || !env.DB) {
    return new Response('Dynamic QR database is not configured.', { status: 503 });
  }

  const ip = getTrustedClientIp(request);
  if (isRateLimited(`redir:${ip}`, 120, 60 * 1000)) {
    return new Response('Too Many Requests', { status: 429, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }

  const row = await env.DB.prepare(
    'SELECT id, destination_url, enabled FROM dynamic_qrs WHERE id = ?'
  ).bind(id).first();

  if (!row) {
    return new Response(
      '<!DOCTYPE html><html><body style="font-family:sans-serif;padding:40px;text-align:center"><h1>QR Code Not Found</h1><p>This dynamic QR link does not exist.</p></body></html>',
      { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
    );
  }

  if (row.enabled !== 1) {
    return new Response(
      '<!DOCTYPE html><html><body style="font-family:sans-serif;padding:40px;text-align:center"><h1>QR Code Paused</h1><p>The owner has temporarily disabled this dynamic QR code.</p></body></html>',
      { status: 410, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
    );
  }

  const dest = validateSafeHttpUrl(row.destination_url);
  if (!dest) {
    return new Response('Invalid destination URL', { status: 400, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }

  const ua = request.headers.get('user-agent') || '';
  const device = /mobile|android|iphone|ipad/i.test(ua) ? 'Mobile' : (ua ? 'Desktop' : 'Other');
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);

  // Atomic D1 batch so analytics are never lost or half-written during redirect
  await env.DB.batch([
    env.DB.prepare('UPDATE dynamic_qrs SET scan_count = scan_count + 1, updated_at = ? WHERE id = ? AND enabled = 1').bind(now, id),
    env.DB.prepare('INSERT INTO dynamic_daily_stats (qr_id, day, count) VALUES (?, ?, 1) ON CONFLICT(qr_id, day) DO UPDATE SET count = count + 1').bind(id, day),
    env.DB.prepare('INSERT INTO dynamic_recent_scans (qr_id, ts, device) VALUES (?, ?, ?)').bind(id, now, device),
    env.DB.prepare('DELETE FROM dynamic_recent_scans WHERE qr_id = ? AND id NOT IN (SELECT id FROM dynamic_recent_scans WHERE qr_id = ? ORDER BY ts DESC, id DESC LIMIT 30)').bind(id, id)
  ]);

  return new Response(null, {
    status: 302,
    headers: {
      'Location': dest,
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'Referrer-Policy': 'no-referrer'
    }
  });
}
