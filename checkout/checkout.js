(() => {
  const reference = document.querySelector('#reference');
  const form = document.querySelector('#reference-form');
  const container = document.querySelector('#paypal-container');
  const paymentMethod = document.querySelector('#payment-method');
  const environmentLabel = document.querySelector('#environment-label');
  const environmentNote = document.querySelector('#environment-note');
  const fallback = document.querySelector('#fallback');
  let environment = 'sandbox';
  const result = document.querySelector('#result');
  const retry = document.querySelector('#retry');
  const reset = document.querySelector('#reset');
  let key = 'pp-checkout-v1';
  let saved = null, session = null, button = null, busy = false, confirming = false;
  const message = text => { result.textContent = text; };
  function persist() { try { sessionStorage.setItem(key, JSON.stringify(saved)); } catch {} }
  function clear() {
    saved = null;
    try { sessionStorage.removeItem(key); } catch {}
    reference.disabled = false; reference.value = '';
    retry.hidden = true; reset.hidden = true; paymentMethod.hidden = false;
    if (button) button.disabled = false;
    message('Enter your project reference to start a payment.');
  }
  async function api(path, body) {
    const response = await fetch(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'REQUEST_FAILED');
    return data;
  }
  const endpoint = action => '/api/checkouts/' + saved.id + '/' + action;
  async function createOrder() {
    if (!form.reportValidity()) throw new Error('REFERENCE_REQUIRED');
    const ref = reference.value.trim();
    if (ref.length < 2) throw new Error('REFERENCE_REQUIRED');
    if (!saved) { saved = { id: crypto.randomUUID(), reference: ref }; persist(); }
    reference.value = saved.reference; reference.disabled = true;
    const data = await api(endpoint('create'), { checkoutId: saved.id, reference: saved.reference });
    saved.orderId = data.orderId; persist();
    return { orderId: data.orderId };
  }
  async function confirm() {
    if (!saved?.orderId || confirming) return;
    confirming = true; retry.hidden = true; paymentMethod.hidden = true;
    message('Confirming payment with PayPal…');
    try {
      const data = await api(endpoint('capture'), { orderId: saved.orderId });
      if (data.status === 'COMPLETED') {
        message((environment === 'sandbox' ? 'Sandbox payment confirmed. ' : 'Payment confirmed. ') + 'Capture reference: ' + data.captureId);
        reset.hidden = false; reference.disabled = true;
      } else if (data.status === 'PENDING') {
        message('PayPal is still processing this payment. Check confirmation again shortly.');
        retry.hidden = false;
      } else {
        message('PayPal returned status ' + data.status + '. Contact us if you need help.');
        reset.hidden = false;
      }
    } catch (error) {
      if (error.message === 'PAYMENT_DECLINED') {
        message('Payment declined. Start again to choose another payment method.');
        reset.hidden = false;
      } else {
        message('Confirmation is uncertain. Retry confirmation for this same order.');
        retry.hidden = false;
      }
    } finally { confirming = false; }
  }
  form.addEventListener('submit', e => e.preventDefault());
  retry.addEventListener('click', confirm);
  reset.addEventListener('click', clear);
  async function init() {
    const response = await fetch('/api/config', { cache: 'no-store' });
    if (!response.ok) throw new Error('SANDBOX_NOT_CONFIGURED');
    const config = await response.json();
    if (!['sandbox', 'live'].includes(config.environment)) throw new Error('INVALID_ENVIRONMENT');
    environment = config.environment;
    reset.textContent = environment === 'sandbox' ? 'Start another test' : 'Start another payment';
    key = 'pp-' + environment + '-checkout-v1';
    try { saved = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch {}
    environmentLabel.textContent = environment === 'sandbox' ? 'SANDBOX · TEST PAYMENTS ONLY' : 'SECURE PAYMENT';
    environmentNote.hidden = false;
    environmentNote.textContent = environment === 'sandbox' ? 'This page uses PayPal sandbox accounts. No real payment is collected.' : 'Payments are processed securely by PayPal.';
    if (saved?.id && saved.reference) {
      reference.value = saved.reference; reference.disabled = true;
      if (saved.approved && saved.orderId) { await confirm(); return; }
    } else saved = null;
    const script = document.createElement('script');
    script.src = environment === 'sandbox' ? 'https://www.sandbox.paypal.com/web-sdk/v6/core' : 'https://www.paypal.com/web-sdk/v6/core';
    await new Promise((resolve, reject) => { script.onload = resolve; script.onerror = reject; document.head.append(script); });
    const sdk = await window.paypal.createInstance({ clientId: config.clientId, components: ['paypal-payments'], pageType: 'checkout' });
    const methods = await sdk.findEligibleMethods({ currencyCode: 'GBP', amount: '50.00' });
    if (!methods.isEligible('paypal')) {
      message('PayPal is unavailable for this account or browser.');
      if (environment === 'live') fallback.hidden = false;
      return;
    }
    session = sdk.createPayPalOneTimePaymentSession({
      onApprove: async data => {
        if (!saved || data.orderId !== saved.orderId) { message('Order mismatch. Contact support.'); return; }
        saved.approved = true; persist(); await confirm();
      },
      onCancel: () => { message('Payment cancelled. You can try again.'); },
      onError: () => { message('Checkout could not start. Try again with the same reference.'); }
    });
    button = document.createElement('paypal-button');
    button.setAttribute('type', 'pay'); button.className = 'paypal-white';
    button.addEventListener('click', async () => {
      if (busy || !form.reportValidity()) return;
      busy = true;
      try { await session.start({ presentationMode: 'auto' }, createOrder()); }
      catch { message('Checkout could not start. Try again with the same reference.'); }
      finally { busy = false; }
    });
    container.append(button);
    message('Enter your project reference to start a payment.');
  }
  init().catch(() => {
    message('Checkout is temporarily unavailable.');
    if (location.hostname === 'processpending.co.uk' || location.hostname === 'www.processpending.co.uk') fallback.hidden = false;
  });
})();
