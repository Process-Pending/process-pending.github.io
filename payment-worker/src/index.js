import { PRICE, UUID, validOrderId, referenceValue, orderBody, captureResult, sameOrigin, donationAmount, donationMessage, donationOrderBody } from './core.js';

const json = (data, status = 200) => Response.json(data, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});
const fail = (code, status) => json({ error: code }, status);
class PayPalError extends Error {
  constructor(status, detail) { super('PayPal request failed'); this.status = status; this.detail = detail; }
}
const tokens = new Map();
function configured(env) {
  return (env.PAYPAL_ENV === 'sandbox' || (env.PAYPAL_ENV === 'live' && env.ENABLE_LIVE_PAYMENTS === 'yes' && !!env.PAYPAL_WEBHOOK_ID)) && !!env.PAYPAL_CLIENT_ID && !!env.PAYPAL_CLIENT_SECRET;
}
const paypalBase = env => env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
async function token(env) {
  if (!configured(env)) throw new PayPalError(503, 'NOT_CONFIGURED');
  const cached = tokens.get(env.PAYPAL_ENV + ':' + env.PAYPAL_CLIENT_ID);
  if (cached && cached.until > Date.now()) return cached.value;
  const credentials = btoa(env.PAYPAL_CLIENT_ID + ':' + env.PAYPAL_CLIENT_SECRET);
  const res = await fetch(paypalBase(env) + '/v1/oauth2/token', {
    method: 'POST', headers: { Authorization: 'Basic ' + credentials, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials', signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw new PayPalError(res.status, 'AUTH_FAILED');
  const data = await res.json();
  if (!data.access_token || !Number.isFinite(data.expires_in)) throw new PayPalError(502, 'AUTH_FAILED');
  tokens.set(env.PAYPAL_ENV + ':' + env.PAYPAL_CLIENT_ID, { value: data.access_token, until: Date.now() + Math.max(0, data.expires_in - 60) * 1000 });
  return data.access_token;
}
async function paypal(env, path, method = 'GET', body, requestId) {
  const access = await token(env);
  const headers = { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json', Prefer: 'return=representation' };
  if (requestId) headers['PayPal-Request-Id'] = requestId;
  const response = await fetch(paypalBase(env) + path, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new PayPalError(response.status, data?.details?.[0]?.issue || data?.name || 'PAYPAL_ERROR');
  return data;
}
async function readJson(request, max = 4096) {
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > max) throw new Error('TOO_LARGE');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('NO_BODY');
  let size = 0; const parts = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel(); throw new Error('TOO_LARGE'); }
    parts.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes));
}
function checkoutStub(env, id) { return env.CHECKOUTS.get(env.CHECKOUTS.idFromName(id)); }
function forward(stub, action, data) {
  return stub.fetch('https://checkout.internal/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === '/api/config' && request.method === 'GET') {
      if (!configured(env)) return fail('PAYMENTS_NOT_CONFIGURED', 503);
      if (env.PAYPAL_ENV === 'live') {
        try { await token(env); } catch { return fail('PAYPAL_AUTH_UNAVAILABLE', 503); }
      }
      return json({ clientId: env.PAYPAL_CLIENT_ID, currency: PRICE.currency_code, amount: PRICE.value, environment: env.PAYPAL_ENV });
    }
    if (path === '/api/paypal/webhook' && request.method === 'POST') {
      if (!configured(env) || !env.PAYPAL_WEBHOOK_ID) return fail('WEBHOOK_NOT_CONFIGURED', 503);
      try {
        const event = await readJson(request, 65536);
        const h = request.headers;
        const verification = {
          auth_algo: h.get('PAYPAL-AUTH-ALGO'), cert_url: h.get('PAYPAL-CERT-URL'),
          transmission_id: h.get('PAYPAL-TRANSMISSION-ID'), transmission_sig: h.get('PAYPAL-TRANSMISSION-SIG'),
          transmission_time: h.get('PAYPAL-TRANSMISSION-TIME'), webhook_id: env.PAYPAL_WEBHOOK_ID, webhook_event: event
        };
        if (Object.values(verification).some(v => !v)) return fail('INVALID_SIGNATURE', 400);
        const check = await paypal(env, '/v1/notifications/verify-webhook-signature', 'POST', verification);
        if (check.verification_status !== 'SUCCESS') return fail('INVALID_SIGNATURE', 400);
        if (!['PAYMENT.CAPTURE.COMPLETED', 'PAYMENT.CAPTURE.DENIED', 'PAYMENT.CAPTURE.REFUNDED'].includes(event.event_type)) return json({ received: true });
        let related = event.resource?.supplementary_data?.related_ids;
        if (!related?.order_id && event.event_type === 'PAYMENT.CAPTURE.REFUNDED' && validOrderId(related?.capture_id)) {
          const capture = await paypal(env, '/v2/payments/captures/' + related.capture_id);
          related = capture.supplementary_data?.related_ids;
        }
        if (!validOrderId(related?.order_id)) return fail('ORDER_REFERENCE_MISSING', 503);
        const order = await paypal(env, '/v2/checkout/orders/' + related.order_id);
        const id = order.purchase_units?.[0]?.custom_id;
        if (!UUID.test(id || '') || !event.id) return fail('ORDER_REFERENCE_MISSING', 503);
        return await forward(checkoutStub(env, id), 'event', { event, order });
      } catch { return fail('WEBHOOK_PROCESSING_FAILED', 503); }
    }
    const match = /^\/api\/(checkouts|donations)\/([^/]+)\/(create|capture|status)$/.exec(path);
    if (match && request.method === 'POST') {
      if (!configured(env)) return fail('SANDBOX_NOT_CONFIGURED', 503);
      if (!sameOrigin(request)) return fail('ORIGIN_DENIED', 403);
      if (!UUID.test(match[2])) return fail('INVALID_CHECKOUT', 400);
      try {
        const ip = request.headers.get('CF-Connecting-IP') || 'local';
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip)))].map(b => b.toString(16).padStart(2, '0')).join('');
        const limiter = env.RATE_LIMITS.get(env.RATE_LIMITS.idFromName(hash));
        const allowed = await limiter.fetch('https://limit.internal/');
        if (!allowed.ok) return fail('RATE_LIMITED', 429);
        const data = await readJson(request);
        if (!data || typeof data !== 'object' || (match[3] === 'create' && data.checkoutId !== match[2])) return fail('INVALID_CHECKOUT', 400);
        return await forward(checkoutStub(env, match[2]), match[3], { ...data, kind: match[1] === 'donations' ? 'donation' : 'deposit' });
      } catch { return fail('INVALID_REQUEST', 400); }
    }
    if (path.startsWith('/api/')) return fail('NOT_FOUND', 404);
    if (request.method !== 'GET' && request.method !== 'HEAD') return fail('METHOD_NOT_ALLOWED', 405);
    if (path === '/checkout' || path.startsWith('/checkout/')) {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = path === '/checkout' || path === '/checkout/' ? '/' : path.slice('/checkout'.length);
      return env.ASSETS.fetch(new Request(assetUrl, request));
    }
    return env.ASSETS.fetch(request);
  }
};

export class RateLimit {
  constructor(state) { this.state = state; }
  async fetch() {
    const storage = this.state.storage;
    const now = Date.now(), minute = Math.floor(now / 60000);
    const previous = await storage.get('bucket');
    const count = previous?.minute === minute ? previous.count + 1 : 1;
    await storage.put('bucket', { minute, count });
    await storage.setAlarm((minute + 2) * 60000);
    return json({ allowed: count <= 60 }, count <= 60 ? 200 : 429);
  }
  async alarm() { await this.state.storage.deleteAll(); }
}

export class Checkout {
  constructor(state, env) { this.state = state; this.env = env; this.queue = Promise.resolve(); }
  fetch(request) {
    const next = this.queue.then(() => this.handle(request)).catch(() => fail('CHECKOUT_TEMPORARILY_UNAVAILABLE', 503));
    this.queue = next.then(() => undefined);
    return next;
  }
  async handle(request) {
    const action = new URL(request.url).pathname.slice(1);
    const data = await request.json();
    const storage = this.state.storage;
    let record = await storage.get('checkout');
    if (action === 'create') {
      const isDonation = data.kind === 'donation';
      const amount = isDonation ? donationAmount(data.amount) : null;
      const note = isDonation ? donationMessage(data.message ?? '') : '';
      const reference = isDonation ? 'Donation' : referenceValue(data.reference);
      if (!UUID.test(data.checkoutId || '') || !reference || (isDonation && (!amount || note === null))) return fail('INVALID_REFERENCE', 400);
      if (record && (record.id !== data.checkoutId || record.reference !== reference ||
          (record.kind || 'deposit') !== (isDonation ? 'donation' : 'deposit') ||
          (isDonation && (record.amount?.value !== amount.value || record.message !== note)))) return fail('CHECKOUT_CONFLICT', 409);
      if (!record) {
        record = { id: data.checkoutId, reference, ...(isDonation ? { kind: 'donation', amount, message: note } : {}), createRequestId: crypto.randomUUID(), captureRequestId: crypto.randomUUID(), status: 'CREATING', createdAt: new Date().toISOString() };
        await storage.put('checkout', record);
      }
      if (!record.orderId) {
        if (Date.now() - Date.parse(record.createdAt) > 5 * 60 * 60 * 1000) return fail('RECONCILIATION_REQUIRED', 409);
        try {
          const order = await paypal(this.env, '/v2/checkout/orders', 'POST', (record.kind === 'donation' ? donationOrderBody(record.id, record.amount, record.message) : orderBody(record.id, record.reference)), record.createRequestId);
          if (!validOrderId(order.id)) return fail('INVALID_PAYPAL_RESPONSE', 502);
          record.orderId = order.id; record.status = 'CREATED';
          await storage.put('checkout', record);
        } catch (error) {
          if (record.kind === 'donation' && error instanceof PayPalError && error.status === 403) return fail('DONATION_NOT_ENABLED', 403);
          return fail('CREATE_RETRY', 503);
        }
      }
      return json({ orderId: record.orderId, status: record.status });
    }
    if (!record) return fail('CHECKOUT_NOT_FOUND', 404);
    if (action === 'status') return json({ orderId: record.orderId, status: record.status, captureId: record.captureId });
    if (action === 'event') {
      if (data.order?.id !== record.orderId || data.order?.purchase_units?.[0]?.custom_id !== record.id) return fail('ORDER_MISMATCH', 409);
      const eventId = data.event?.id;
      if (typeof eventId !== 'string' || eventId.length > 128) return fail('INVALID_EVENT', 400);
      if (await storage.get('event:' + eventId)) return json({ received: true });
      const capture = captureResult(data.order, record.amount || PRICE);
      if (capture) {
        record.captureId = capture.captureId;
        record.status = capture.status;
      } else if (data.event.event_type === 'PAYMENT.CAPTURE.DENIED' && record.status !== 'COMPLETED') record.status = 'DECLINED';
      else return fail('CAPTURE_NOT_CONFIRMED', 503);
      await storage.put({ checkout: record, ['event:' + eventId]: true });
      return json({ received: true });
    }
    if (action !== 'capture' || !validOrderId(data.orderId) || data.orderId !== record.orderId) return fail('ORDER_MISMATCH', 409);
    if (['COMPLETED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(record.status)) return json({ status: record.status, captureId: record.captureId });
    if (record.status === 'PENDING') {
      try {
        const current = await paypal(this.env, '/v2/checkout/orders/' + record.orderId);
        const capture = captureResult(current, record.amount || PRICE);
        if (!capture || current.purchase_units?.[0]?.custom_id !== record.id) return fail('CAPTURE_RETRY', 503);
        record.status = capture.status; record.captureId = capture.captureId;
        await storage.put('checkout', record);
        return json({ status: record.status, captureId: record.captureId });
      } catch { return fail('CAPTURE_RETRY', 503); }
    }
    let order;
    try {
      order = await paypal(this.env, '/v2/checkout/orders/' + record.orderId + '/capture', 'POST', {}, record.captureRequestId);
    } catch (error) {
      if (error.detail === 'INSTRUMENT_DECLINED') return fail('PAYMENT_DECLINED', 422);
      // A response may have been lost after PayPal captured. Reconcile before reporting failure.
      try { order = await paypal(this.env, '/v2/checkout/orders/' + record.orderId); }
      catch { return fail('CAPTURE_RETRY', 503); }
    }
    if (order.id !== record.orderId || order.purchase_units?.[0]?.custom_id !== record.id) return fail('ORDER_MISMATCH', 409);
    const capture = captureResult(order, record.amount || PRICE);
    if (!capture) return fail('CAPTURE_RETRY', 503);
    record.status = capture.status; record.captureId = capture.captureId;
    await storage.put('checkout', record);
    return json({ status: record.status, captureId: record.captureId });
  }
}
