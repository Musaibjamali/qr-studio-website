// Shared Web-Standard security, URL validation, token hashing, and rate-limit helpers for Cloudflare Workers/Pages Functions

export function isNonPublicIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // Unspecified, private, loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // Private 172.16.0.0/12
  if (a === 192 && b === 168) return true; // Private 192.168.0.0/16
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved/broadcast
  return false;
}

export function isNonPublicIpv6(ip) {
  const h = ip.toLowerCase().split('%')[0];
  if (!h || h === '::' || h === '::1') return true;
  const v4Dotted = h.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Dotted) return isNonPublicIpv4(v4Dotted[1]);
  const v4Hex = h.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (v4Hex) {
    const hi = parseInt(v4Hex[1], 16);
    const lo = parseInt(v4Hex[2], 16);
    return isNonPublicIpv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
  }
  const firstHextet = parseInt((h.split(':')[0] || '0'), 16);
  if (Number.isNaN(firstHextet)) return true;
  if ((firstHextet & 0xfe00) === 0xfc00) return true; // ULA fc00::/7
  if ((firstHextet & 0xffc0) === 0xfe80) return true; // Link-local fe80::/10
  if ((firstHextet & 0xff00) === 0xff00) return true; // Multicast ff00::/8
  return false;
}

export function isPrivateOrLocalHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return isNonPublicIpv4(h);
  if (h.includes(':')) return isNonPublicIpv6(h);
  if (!h.includes('.')) return true;
  return false;
}

export function validateSafeHttpUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    const h = u.hostname.toLowerCase();
    if (!h || isPrivateOrLocalHost(h) || h === 'your-domain.example' || h.endsWith('.example')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function getValidatedPublicBaseUrl(env) {
  const raw = String((env && env.PUBLIC_BASE_URL) || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    const h = u.hostname.toLowerCase();
    if (!h || isPrivateOrLocalHost(h) || h === 'your-domain.example' || h.endsWith('.example')) return null;
    return u.origin + u.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function getTrustedClientIp(request) {
  // Always use Cloudflare's trusted CF-Connecting-IP header; never trust spoofable X-Forwarded-For
  return request.headers.get('cf-connecting-ip') || 'unknown';
}

export function randomBase64Url(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(value) {
  const data = new TextEncoder().encode(String(value || ''));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export function constantTimeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Zero-D1-write in-isolate rate limiter (complements Cloudflare WAF Rate Limiting rules)
const _buckets = new Map();
export function isRateLimited(key, maxReqs, windowMs) {
  const now = Date.now();
  const arr = (_buckets.get(key) || []).filter(ts => now - ts < windowMs);
  if (arr.length >= maxReqs) return true;
  arr.push(now);
  if (_buckets.size > 5000) _buckets.clear();
  _buckets.set(key, arr);
  return false;
}

export function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export async function readJsonLimited(request, limit = 16384) {
  const text = await request.text();
  if (text.length > limit) throw new Error('PAYLOAD_TOO_LARGE');
  return JSON.parse(text);
}
