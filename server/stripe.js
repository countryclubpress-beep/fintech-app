// Stripe payment provider adapter. Keys stay on the server (Worker secrets).
// Deposits use Stripe Checkout; withdrawals use Stripe Payouts. When no key is
// configured the endpoints return provider_not_configured and no money moves.

export class StripeError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'StripeError';
    this.status = status;
  }
}

export function stripeConfigured(env) {
  return Boolean(env.STRIPE_SECRET_KEY);
}

function flatten(value, prefix, out) {
  if (value === undefined || value === null) return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => flatten(item, `${prefix}[${index}]`, out));
    return;
  }
  if (typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      flatten(item, prefix ? `${prefix}[${key}]` : key, out);
    }
    return;
  }
  out[prefix] = String(value);
}

async function stripeRequest(env, method, path, params, options = {}) {
  const base = (env.STRIPE_API_BASE || 'https://api.stripe.com').replace(/\/$/, '');
  const headers = {
    Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
    'Content-Type': 'application/x-www-form-urlencoded',
  };
  if (options.account) headers['Stripe-Account'] = options.account;
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  let body;
  if (params) {
    const flat = {};
    flatten(params, '', flat);
    body = new URLSearchParams(flat).toString();
  }
  let res;
  try {
    res = await fetch(`${base}${path}`, { method, headers, body });
  } catch (error) {
    throw new StripeError(`Could not reach the payment provider: ${error?.message || 'network error'}`, 502);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new StripeError(data?.error?.message || `Payment provider request failed (${res.status})`, res.status);
  }
  return data;
}

export function createCheckoutSession(env, { depositId, userId, amountCents, origin, email }) {
  return stripeRequest(env, 'POST', '/v1/checkout/sessions', {
    mode: 'payment',
    success_url: `${origin}/?deposit=success&deposit_id=${encodeURIComponent(depositId)}`,
    cancel_url: `${origin}/?deposit=cancel&deposit_id=${encodeURIComponent(depositId)}`,
    client_reference_id: depositId,
    customer_email: email,
    line_items: [
      {
        price_data: {
          currency: 'usd',
          product_data: { name: 'Cash balance deposit' },
          unit_amount: amountCents,
        },
        quantity: 1,
      },
    ],
    metadata: { deposit_id: depositId, user_id: userId },
    payment_intent_data: { metadata: { deposit_id: depositId, user_id: userId } },
  }, { idempotencyKey: `deposit_${depositId}` });
}

export function retrieveCheckoutSession(env, sessionId) {
  return stripeRequest(env, 'GET', `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`);
}

export function expireCheckoutSession(env, sessionId) {
  return stripeRequest(env, 'POST', `/v1/checkout/sessions/${encodeURIComponent(sessionId)}/expire`);
}

export function createPayout(env, { amountCents, destination, idempotencyKey, description, metadata, account }) {
  return stripeRequest(env, 'POST', '/v1/payouts', {
    amount: amountCents,
    currency: 'usd',
    destination,
    description,
    metadata,
  }, { idempotencyKey, account });
}

/** Verify a Stripe webhook signature (t=timestamp,v1=signature) and return the event. */
export async function verifyStripeWebhook(env, rawBody, signatureHeader) {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new StripeError('Webhook secret is not configured', 503);
  if (!signatureHeader) throw new StripeError('Missing signature', 400);
  let timestamp = null;
  const signatures = [];
  for (const part of signatureHeader.split(',')) {
    const [key, value] = part.split('=');
    if (key === 't') timestamp = Number(value);
    else if (key === 'v1') signatures.push(value);
  }
  if (!timestamp || !Number.isFinite(timestamp) || signatures.length === 0) {
    throw new StripeError('Malformed signature', 400);
  }
  if (Math.abs(Date.now() / 1000 - timestamp) > 300) {
    throw new StripeError('Signature timestamp is outside the allowed tolerance', 400);
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${rawBody}`));
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  let matched = false;
  for (const candidate of signatures) {
    if (candidate.length !== expected.length) continue;
    let diff = 0;
    for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ candidate.charCodeAt(i);
    if (diff === 0) matched = true;
  }
  if (!matched) throw new StripeError('Signature verification failed', 400);
  try {
    return JSON.parse(rawBody);
  } catch {
    throw new StripeError('Invalid webhook payload', 400);
  }
}
