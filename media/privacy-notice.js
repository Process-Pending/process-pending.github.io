(() => {
  'use strict';
  const storageKey = 'pp-cookie-notice-v1';
  const lifetime = 180 * 24 * 60 * 60 * 1000;
  let opener = null;

  const cookieIcon = `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true"><path d="M52 31c-5 0-9-3-10-8-5 0-9-4-9-9-2-1-4-2-6-2C16 12 8 21 8 32s9 20 20 20 21-8 24-21Z" stroke="currentColor" stroke-width="2.7" stroke-linejoin="round"/><circle cx="21" cy="27" r="2.8" fill="currentColor"/><circle cx="30" cy="39" r="3" fill="currentColor"/><circle cx="38" cy="30" r="2.3" fill="currentColor"/><circle cx="17" cy="38" r="1.8" fill="currentColor"/><circle cx="48" cy="14" r="2.1" fill="currentColor"/><circle cx="54" cy="22" r="1.7" fill="currentColor"/></svg>`;
  const panel = document.createElement('aside');
  panel.className = 'pp-privacy-notice';
  panel.setAttribute('aria-labelledby', 'pp-notice-title');
  panel.hidden = true;
  panel.innerHTML = `
    <div class="pp-notice-top">
      <div class="pp-cookie-mark">${cookieIcon}</div>
      <div><p class="pp-notice-kicker">Process Pending · Privacy centre</p><h2 id="pp-notice-title" tabindex="-1">Cookies &amp; privacy</h2></div>
      <button class="pp-notice-close" type="button" aria-label="Close privacy notice"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
    </div>
    <div class="pp-notice-tabs" role="tablist" aria-label="Privacy information">
      <button type="button" role="tab" id="pp-tab-cookies" aria-controls="pp-panel-cookies" aria-selected="true" tabindex="0">Cookie policy</button>
      <button type="button" role="tab" id="pp-tab-privacy" aria-controls="pp-panel-privacy" aria-selected="false" tabindex="-1">Privacy policy</button>
    </div>
    <div class="pp-notice-content" id="pp-panel-cookies" role="tabpanel" aria-labelledby="pp-tab-cookies" tabindex="0">
      <p>This site uses essential browser storage for your notice choice and checkout. PayPal may use cookies when you visit checkout.</p>
      <a href="/cookies/">Read the cookie policy <span aria-hidden="true">↗</span></a>
    </div>
    <div class="pp-notice-content" id="pp-panel-privacy" role="tabpanel" aria-labelledby="pp-tab-privacy" tabindex="0" hidden>
      <p>Learn what Process Pending handles when you browse, contact us or make a payment, and how to exercise your privacy rights.</p>
      <a href="/privacy/">Read the privacy policy <span aria-hidden="true">↗</span></a>
    </div>
    <div class="pp-notice-bottom"><span><i aria-hidden="true"></i> No advertising trackers added by us</span><button class="pp-notice-done" type="button">Got it <span aria-hidden="true">✓</span></button></div>
  `;
  document.body.append(panel);
  const tabs = [...panel.querySelectorAll('[role="tab"]')];
  const panels = [...panel.querySelectorAll('[role="tabpanel"]')];

  function selectTab(index, focus = false) {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
    if (focus) tabs[index].focus();
  }
  function acknowledged() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (saved && Number.isFinite(saved.until) && saved.until > Date.now()) return true;
      if (saved) localStorage.removeItem(storageKey);
      return false;
    } catch { return false; }
  }
  function close() {
    try { localStorage.setItem(storageKey, JSON.stringify({ until: Date.now() + lifetime })); } catch {}
    panel.hidden = true;
    if (opener && document.contains(opener)) opener.focus();
    opener = null;
  }
  function open(trigger) {
    opener = trigger || null;
    selectTab(0);
    panel.hidden = false;
    if (trigger) panel.querySelector('#pp-notice-title').focus();
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(index));
    tab.addEventListener('keydown', event => {
      let next;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') next = (index + 1) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      selectTab(next, true);
    });
  });
  panel.querySelector('.pp-notice-close').addEventListener('click', close);
  panel.querySelector('.pp-notice-done').addEventListener('click', close);
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); }
  });
  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-cookie-notice]');
    if (trigger) { event.preventDefault(); open(trigger); }
  });
  if (!acknowledged()) open(null);
})();
