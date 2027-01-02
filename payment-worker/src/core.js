export const PRICE = Object.freeze({ currency_code: 'GBP', value: '50.00' });
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const validOrderId = s => typeof s === 'string' && /^[A-Z0-9]{10,32}$/.test(s);
export function referenceValue(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return v.length >= 2 && v.length <= 80 && !/[\u0000-\u001f\u007f]/.test(v) ? v : null;
}
export function orderBody(checkoutId, reference) {
  return {
    intent: 'CAPTURE',
    purchase_units: [{
      custom_id: checkoutId,
      description: 'Agreed project deposit · ' + reference,
      amount: { ...PRICE }
    }],
    application_context: { shipping_preference: 'NO_SHIPPING' }
  };
}
export function captureResult(order, expected = PRICE) {
  const units = order?.purchase_units;
  if (!Array.isArray(units) || units.length !== 1) return null;
  const captures = units[0]?.payments?.captures;
  if (!Array.isArray(captures) || captures.length !== 1) return null;
  const capture = captures[0];
  if (capture?.amount?.currency_code !== expected.currency_code || capture?.amount?.value !== expected.value || typeof capture.id !== 'string') return null;
  if (!['COMPLETED', 'PENDING', 'REFUNDED', 'PARTIALLY_REFUNDED', 'DECLINED', 'FAILED'].includes(capture.status)) return null;
  return { captureId: capture.id, status: capture.status };
}
export function sameOrigin(request) {
  return request.headers.get('Origin') === new URL(request.url).origin;
}

export function donationAmount(value) {
  if (typeof value !== 'string' || !/^\d{1,6}\.\d{2}$/.test(value) || Number(value) <= 0) return null;
  return { currency_code: 'GBP', value: Number(value).toFixed(2) };
}
export function donationMessage(value) {
  if (typeof value !== 'string' || value.length > 120 || /[\u0000-\u001f\u007f]/.test(value)) return null;
  return value.trim();
}
export function donationOrderBody(id, amount, message) {
  return {
    intent: 'CAPTURE',
    purchase_units: [{
      custom_id: id,
      description: 'Process Pending — Feed the bots',
      amount: { ...amount, breakdown: { item_total: { ...amount } } },
      items: [{ name: 'Process Pending donation', ...(message ? { description: message } : {}), quantity: '1', unit_amount: { ...amount }, category: 'DONATION' }]
    }],
    application_context: { shipping_preference: 'NO_SHIPPING' }
  };
}
