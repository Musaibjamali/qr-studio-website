import { getTrustedClientIp, isRateLimited, jsonResponse, readJsonLimited } from '../_lib/security.js';

export async function onRequestPost({ request, env }) {
  const ip = getTrustedClientIp(request);
  if (isRateLimited(`contact:${ip}`, 5, 15 * 60 * 1000)) {
    return jsonResponse({ ok: false, configured: true, error: 'Too many requests. Please wait a few minutes before trying again.' }, 429);
  }

  let data;
  try {
    data = await readJsonLimited(request);
  } catch (e) {
    return jsonResponse({ ok: false, error: 'Invalid request body.' }, e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400);
  }

  if (data._gotcha) return jsonResponse({ ok: false, error: 'Spam check failed.' }, 400);

  const name = String(data.name || '').trim();
  const email = String(data.email || '').trim();
  const topic = String(data.topic || 'General Feedback').trim().slice(0, 80);
  const message = String(data.message || '').trim();

  if (!name || name.length > 100) return jsonResponse({ ok: false, error: 'Please provide a valid name (1–100 characters).' }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) return jsonResponse({ ok: false, error: 'Please provide a valid email address.' }, 400);
  if (!message || message.length < 5 || message.length > 4000) return jsonResponse({ ok: false, error: 'Message must be between 5 and 4000 characters.' }, 400);

  const resendKey = env && env.RESEND_API_KEY;
  const toEmail = env && env.CONTACT_TO_EMAIL;
  const fromEmail = (env && env.CONTACT_FROM_EMAIL) || 'QR Studio <noreply@qrstudio.app>';

  if (!resendKey || !toEmail) {
    return jsonResponse({
      ok: false,
      configured: false,
      error: 'Email delivery is not configured on this server yet. Set RESEND_API_KEY and CONTACT_TO_EMAIL secrets in Cloudflare Pages to enable live delivery.'
    }, 503);
  }

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: fromEmail,
        to: [toEmail],
        reply_to: email,
        subject: `[QR Studio Contact] ${topic} — ${name}`,
        text: `Name: ${name}\nEmail: ${email}\nTopic: ${topic}\n\n${message}`
      })
    });
    if (!resp.ok) return jsonResponse({ ok: false, configured: true, error: 'Upstream email provider rejected the request.' }, 502);
    return jsonResponse({ ok: true, configured: true, message: 'Your message has been delivered.' }, 200);
  } catch {
    return jsonResponse({ ok: false, configured: true, error: 'Failed to reach email provider.' }, 502);
  }
}
