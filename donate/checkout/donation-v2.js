(() => {
  const options = [...document.querySelectorAll('input[name="amount"]')];
  const wrap = document.querySelector('#custom-wrap');
  const custom = document.querySelector('#custom-amount');
  const note = document.querySelector('#donor-message');
  const button = document.querySelector('#donate-submit');
  const status = document.querySelector('#donation-status');
  const fallback = document.querySelector('#donation-fallback-wrap');
  let session, saved, busy = false, confirming = false, environment = 'live';
  const key = 'pp-donation-v2';
  const tell = text => { status.textContent = text; };
  function amount() {
    const selected = options.find(el => el.checked)?.value;
    const value = selected === 'custom' ? custom.value.trim() : selected;
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(value || '') || Number(value) <= 0) return null;
    return Number(value).toFixed(2);
  }
  function update() {
    wrap.hidden = !options.some(el => el.checked && el.value === 'custom');
    const value = amount();
    button.disabled = !session || !value || busy || !!saved?.approved;
    if (!value) tell('Enter a valid GBP amount with up to two decimal places.');
    else if (session && !saved?.approved) tell('Selected donation: £' + value + ' GBP.');
  }
  function persist() { try { sessionStorage.setItem(key, JSON.stringify(saved)); } catch {} }
  function clear() { saved = null; try { sessionStorage.removeItem(key); } catch {} }
  async function api(action, body) {
    const response = await fetch('/api/donations/' + saved.id + '/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'REQUEST_FAILED');
    return data;
  }
  async function createOrder() {
    const value = amount(), message = note.value.trim();
    if (!value) throw new Error('INVALID_AMOUNT');
    if (!saved || saved.amount !== value || saved.message !== message) {
      saved = { id: crypto.randomUUID(), amount: value, message }; persist();
    }
    const data = await api('create', { checkoutId: saved.id, amount: saved.amount, message: saved.message });
    saved.orderId = data.orderId; persist();
    return { orderId: data.orderId };
  }
  async function confirm() {
    if (!saved?.orderId || confirming) return;
    confirming = true; busy = true; update(); tell('Confirming your donation with PayPal…');
    try {
      const data = await api('capture', { orderId: saved.orderId });
      if (data.status === 'COMPLETED') {
        clear(); tell('Thank you for feeding the bots. PayPal will send your receipt.');
        button.disabled = true;
      } else { tell('PayPal is still processing this donation. Select the button to check again.'); }
    } catch { tell('Confirmation is uncertain. Select the button to check the same donation again.'); }
    finally {
      confirming = false; busy = false;
      if (saved?.approved) button.disabled = false;
      else button.disabled = true;
    }
  }
  [...options, custom, note].forEach(el => el.addEventListener('input', update));
  button.addEventListener('click', async () => {
    if (busy || !session) return;
    if (saved?.approved) { await confirm(); return; }
    busy = true;
    try { await session.start({ presentationMode: 'auto' }, createOrder()); }
    catch (error) {
      tell(error.message === 'DONATION_NOT_ENABLED'
        ? 'PayPal has not enabled donation orders for this account. Please use the PayPal link below.'
        : 'Could not start the donation. Please try again.');
      if (error.message === 'DONATION_NOT_ENABLED') fallback.hidden = false;
    } finally { busy = false; button.disabled = false; }
  });
  async function init() {
    const response = await fetch('/api/config', { cache: 'no-store' });
    if (!response.ok) throw new Error('CONFIG');
    const config = await response.json(); environment = config.environment;
    try { saved = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch {}
    if (saved?.approved && saved.orderId) { session = {}; await confirm(); return; }
    const script = document.createElement('script');
    script.src = environment === 'sandbox' ? 'https://www.sandbox.paypal.com/web-sdk/v6/core' : 'https://www.paypal.com/web-sdk/v6/core';
    await new Promise((resolve, reject) => { script.onload = resolve; script.onerror = reject; document.head.append(script); });
    const sdk = await window.paypal.createInstance({ clientId: config.clientId, components: ['paypal-payments'], pageType: 'checkout' });
    const methods = await sdk.findEligibleMethods({ currencyCode: 'GBP', amount: amount() || '10.00' });
    if (!methods.isEligible('paypal')) throw new Error('INELIGIBLE');
    session = sdk.createPayPalOneTimePaymentSession({
      onApprove: async data => {
        if (!saved || data.orderId !== saved.orderId) { tell('Order mismatch. Contact support.'); return; }
        saved.approved = true; persist(); await confirm();
      },
      onCancel: () => tell('Donation cancelled. You can try again.'),
      onError: () => tell('PayPal could not complete the donation. Please try again.')
    });
    update();
  }
  update();
  init().catch(() => { tell('PayPal checkout is unavailable. You can enter your amount directly on PayPal.'); fallback.hidden = false; });
})();
