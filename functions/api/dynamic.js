import {
  getValidatedPublicBaseUrl,
  getTrustedClientIp,
  isRateLimited,
  jsonResponse,
  randomBase64Url,
  readJsonLimited,
  sha256Hex,
  validateSafeHttpUrl
} from '../_lib/security.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) {
    return jsonResponse({ ok: false, error: 'D1 database binding (DB) is not configured.' }, 503);
  }
  const publicBase = getValidatedPublicBaseUrl(env);
  if (!publicBase) {
    return jsonResponse({
      ok: false,
      error: 'Dynamic QR is unavailable: PUBLIC_BASE_URL must be configured with a valid public http(s) URL.'
    }, 503);
  }

  const ip = getTrustedClientIp(request);
  if (isRateLimited(`dyn_create:${ip}`, 30, 15 * 60 * 1000)) {
    return jsonResponse({ ok: false, error: 'Rate limit exceeded. Try again later.' }, 429);
  }

  let data;
  try {
    data = await readJsonLimited(request);
  } catch (e) {
    return jsonResponse({ ok: false, error: e.message === 'PAYLOAD_TOO_LARGE' ? 'Payload too large.' : 'Invalid JSON.' }, e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400);
  }

  const dest = validateSafeHttpUrl(data.destinationUrl);
  if (!dest) {
    return jsonResponse({ ok: false, error: 'Destination must be a valid HTTP or HTTPS URL with a public domain.' }, 400);
  }

  const name = String(data.name || 'Dynamic QR').trim().slice(0, 60) || 'Dynamic QR';
  const id = randomBase64Url(9);
  const manageToken = randomBase64Url(18);
  const tokenHash = await sha256Hex(manageToken);
  const now = Date.now();

  await env.DB.prepare(
    'INSERT INTO dynamic_qrs (id, manage_token_hash, name, destination_url, enabled, scan_count, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 0, ?, ?)'
  ).bind(id, tokenHash, name, dest, now, now).run();

  return jsonResponse({
    ok: true,
    id,
    manageToken,
    shortUrl: `${publicBase}/r/${id}`,
    record: {
      id,
      name,
      destinationUrl: dest,
      enabled: true,
      scanCount: 0,
      dailyStats: {},
      recentScans: [],
      createdAt: now,
      updatedAt: now
    }
  }, 201);
}
