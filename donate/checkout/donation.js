(() => {
  const options = [...document.querySelectorAll('input[name="amount"]')];
  const customWrap = document.querySelector('#custom-wrap');
  const customAmount = document.querySelector('#custom-amount');
  const message = document.querySelector('#donor-message');
  const container = document.querySelector('#donation-button');
  const status = document.querySelector('#donation-status');
  const fallback = document.querySelector('#donation-fallback');
  let ready = false, timer;
  function amount() {
    const selected = options.find(el => el.checked)?.value;
    if (selected !== 'custom') return Number(selected).toFixed(2);
    const value = customAmount.value.trim();
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(value) || Number(value) <= 0) return null;
    return Number(value).toFixed(2);
  }
  function render() {
    const selected = options.find(el => el.checked)?.value;
    customWrap.hidden = selected !== 'custom';
    const value = amount();
    container.replaceChildren();
    if (!value) {
      status.textContent = 'Enter a valid GBP amount, with up to two decimal places.';
      return;
    }
    if (!ready) return;
    try {
      window.PayPal.Donation.Button({
        env: 'production',
        hosted_button_id: '24AYZF5VBXBPC',
        amount: value,
        currency_code: 'GBP',
        item_name: 'Process Pending — Feed the bots',
        item_number: 'PP-DONATION',
        custom: message.value.trim(),
        image: {
          src: new URL('/donate/checkout/paypal-donate.svg', location.origin).href,
          title: 'Donate with PayPal',
          alt: 'Donate with PayPal'
        },
        onComplete: params => {
          status.textContent = String(params?.st || '').toLowerCase() === 'completed'
            ? 'Thank you for supporting Process Pending. PayPal will send your receipt.'
            : 'Thank you. Check your PayPal receipt for the final payment status.';
        }
      }).render('#donation-button');
      status.textContent = 'Confirm the amount on PayPal before donating.';
    } catch {
      status.textContent = 'PayPal checkout could not load. Use the hosted donation link below.';
    }
  }
  options.forEach(el => el.addEventListener('change', render));
  [customAmount, message].forEach(el => el.addEventListener('input', () => {
    container.replaceChildren();
    status.textContent = 'Updating donation options…';
    clearTimeout(timer); timer = setTimeout(render, 350);
  }));
  const script = document.createElement('script');
  script.src = 'https://www.paypalobjects.com/donate/sdk/donate-sdk.js';
  script.onload = () => { ready = !!window.PayPal?.Donation?.Button; render(); };
  script.onerror = () => { status.textContent = 'PayPal checkout could not load. Use the hosted donation link below.'; };
  document.head.append(script);
})();
