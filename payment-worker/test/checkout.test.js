import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { Checkout, RateLimit } from '../src/index.js';
import { PRICE, orderBody, captureResult, referenceValue, sameOrigin, validOrderId } from '../src/core.js';

const id = '12345678-1234-4123-8123-123456789abc';
const orderId = 'ORDER123456789';
const env = { PAYPAL_ENV: 'sandbox', PAYPAL_CLIENT_ID: 'sandbox-id', PAYPAL_CLIENT_SECRET: 'sandbox-secret' };
function storage() {
  const values = new Map();
  return {
    async get(k) { return structuredClone(values.get(k)); },
    async put(k, v) { if (typeof k === 'object') Object.entries(k).forEach(([a,b]) => values.set(a, structuredClone(b))); else values.set(k, structuredClone(v)); },
    async setAlarm() {}, async deleteAll() { values.clear(); }
  };
}
const req = (action, body) => new Request('https://checkout.internal/' + action, { method: 'POST', body: JSON.stringify(body) });
const paidOrder = (status = 'COMPLETED') => ({
  id: orderId, purchase_units: [{ custom_id: id, payments: { captures: [{ id: 'CAPTURE123456', status, amount: { ...PRICE } }] } }]
});

test('fixed GBP amount and validated reference', () => {
  assert.deepEqual(orderBody(id, 'PP-001').purchase_units[0].amount, { currency_code: 'GBP', value: '50.00' });
  assert.equal(referenceValue('  PP-001  '), 'PP-001');
  assert.equal(referenceValue('x'), null);
  assert.equal(referenceValue('a\nb'), null);
  assert.equal(validOrderId('../bad'), false);
  assert.equal(sameOrigin(new Request('https://example.com/api', { headers: { Origin: 'https://evil.example' } })), false);
});
test('capture validation rejects altered currency or amount', () => {
  assert.equal(captureResult(paidOrder()).status, 'COMPLETED');
  const bad = paidOrder(); bad.purchase_units[0].payments.captures[0].amount.value = '1.00';
  assert.equal(captureResult(bad), null);
});
test('unconfigured worker fails closed', async () => {
  const response = await worker.fetch(new Request('https://example.com/api/config'), {});
  assert.equal(response.status, 503);
});
test('rejects cross-origin and mismatched checkout IDs', async () => {
  const base = 'https://example.com/api/checkouts/' + id + '/create';
  const r = await worker.fetch(new Request(base, { method: 'POST', headers: { Origin: 'https://evil.example' }, body: '{}' }), env);
  assert.equal(r.status, 403);
  const limits = { idFromName: x => x, get: () => ({ fetch: async () => new Response('ok') }) };
  const mismatch = await worker.fetch(new Request(base, { method: 'POST', headers: { Origin: 'https://example.com' }, body: JSON.stringify({ checkoutId: 'wrong', reference: 'PP-001' }) }), { ...env, RATE_LIMITS: limits });
  assert.equal(mismatch.status, 400);
});
test('create and capture are idempotent and use server prices', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/token')) return Response.json({ access_token: 'test-token', expires_in: 3600 });
    if (url.endsWith('/capture')) return Response.json(paidOrder());
    return Response.json({ id: orderId });
  });
  const checkout = new Checkout({ storage: storage() }, env);
  const body = { checkoutId: id, reference: 'PP-001', amount: '0.01' };
  assert.equal((await checkout.fetch(req('create', body))).status, 200);
  assert.equal((await checkout.fetch(req('create', body))).status, 200);
  const create = calls.find(c => c.url.endsWith('/orders'));
  assert.equal(JSON.parse(create.options.body).purchase_units[0].amount.value, '50.00');
  assert.ok(create.options.headers['PayPal-Request-Id']);
  assert.equal((await checkout.fetch(req('capture', { orderId: 'OTHER123456' }))).status, 409);
  const paid = await checkout.fetch(req('capture', { orderId }));
  assert.equal((await paid.json()).status, 'COMPLETED');
  assert.equal((await checkout.fetch(req('capture', { orderId }))).status, 200);
  assert.equal(calls.filter(c => c.url.endsWith('/capture')).length, 1);
});
test('capture reconciles a lost response', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/token')) return Response.json({ access_token: 'test-token', expires_in: 3600 });
    if (url.endsWith('/capture')) throw new Error('network lost');
    if (url.endsWith('/orders')) return Response.json({ id: orderId });
    return Response.json(paidOrder());
  });
  const checkout = new Checkout({ storage: storage() }, env);
  await checkout.fetch(req('create', { checkoutId: id, reference: 'PP-001' }));
  const response = await checkout.fetch(req('capture', { orderId }));
  assert.equal((await response.json()).status, 'COMPLETED');
});
test('rate limiter caps requests', async () => {
  const limiter = new RateLimit({ storage: storage() });
  for (let i = 0; i < 60; i++) assert.equal((await limiter.fetch()).status, 200);
  assert.equal((await limiter.fetch()).status, 429);
});
test('webhook rejects missing signatures and unconfigured verification', async () => {
  const request = () => new Request('https://example.com/api/paypal/webhook', { method: 'POST', body: JSON.stringify({ id: 'event' }) });
  assert.equal((await worker.fetch(request(), env)).status, 503);
  assert.equal((await worker.fetch(request(), { ...env, PAYPAL_WEBHOOK_ID: 'WH-TEST' })).status, 400);
});
test('verified webhook updates a checkout once', async () => {
  const checkout = new Checkout({ storage: storage() }, env);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    if (url.endsWith('/token')) return Response.json({ access_token: 'test-token', expires_in: 3600 });
    return Response.json({ id: orderId });
  };
  try {
    await checkout.fetch(req('create', { checkoutId: id, reference: 'PP-001' }));
    const event = { id: 'WH-EVENT-1', event_type: 'PAYMENT.CAPTURE.COMPLETED' };
    assert.equal((await checkout.fetch(req('event', { event, order: paidOrder() }))).status, 200);
    assert.equal((await checkout.fetch(req('event', { event, order: paidOrder() }))).status, 200);
    const status = await (await checkout.fetch(req('status', {}))).json();
    assert.equal(status.status, 'COMPLETED');
    assert.equal(status.captureId, 'CAPTURE123456');
  } finally { globalThis.fetch = originalFetch; }
});
test('live payments require explicit enablement and a webhook ID', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, 'https://api-m.paypal.com/v1/oauth2/token');
    return Response.json({ access_token: 'test-token', expires_in: 3600 });
  });
  const live = { PAYPAL_ENV: 'live', PAYPAL_CLIENT_ID: 'test-id', PAYPAL_CLIENT_SECRET: 'test-secret' };
  const config = () => new Request('https://processpending.co.uk/api/config');
  assert.equal((await worker.fetch(config(), live)).status, 503);
  assert.equal((await worker.fetch(config(), { ...live, ENABLE_LIVE_PAYMENTS: 'yes' })).status, 503);
  const response = await worker.fetch(config(), { ...live, ENABLE_LIVE_PAYMENTS: 'yes', PAYPAL_WEBHOOK_ID: 'test-webhook' });
  assert.equal((await response.json()).environment, 'live');
});
test('donations use the selected amount and require matching captures', async t => {
  const calls = [];
  const amount = { currency_code: 'GBP', value: '12.50' };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/token')) return Response.json({ access_token: 'test-token', expires_in: 3600 });
    if (url.endsWith('/capture')) {
      const order = paidOrder(); order.purchase_units[0].payments.captures[0].amount = amount;
      return Response.json(order);
    }
    return Response.json({ id: orderId });
  });
  const checkout = new Checkout({ storage: storage() }, { ...env, PAYPAL_CLIENT_ID: 'donation-test' });
  const body = { checkoutId: id, kind: 'donation', amount: '12.50', message: 'Thanks' };
  assert.equal((await checkout.fetch(req('create', { ...body, amount: '-1.00' }))).status, 400);
  assert.equal((await checkout.fetch(req('create', body))).status, 200);
  const payload = JSON.parse(calls.find(c => c.url.endsWith('/orders')).options.body);
  assert.equal(payload.purchase_units[0].amount.value, '12.50');
  assert.equal(payload.purchase_units[0].items[0].category, 'DONATION');
  assert.equal((await checkout.fetch(req('create', { ...body, amount: '10.00' }))).status, 409);
  assert.equal((await (await checkout.fetch(req('capture', { orderId }))).json()).status, 'COMPLETED');
});
