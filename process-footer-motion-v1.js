(() => {
  if (!('IntersectionObserver' in window)) return;
  const targets = document.querySelectorAll('.footer-art, .footer-bottom');
  if (!targets.length) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function syncMotion() {
    targets.forEach(el => {
      el.classList.toggle('footer-armed', !reduced.matches);
      if (reduced.matches) el.classList.remove('footer-entered');
      else if (el.classList.contains('footer-visible')) el.classList.add('footer-entered');
    });
  }
  syncMotion();
  reduced.addEventListener('change', syncMotion);
  const observer = new IntersectionObserver(entries => {
    entries.forEach(({ target, isIntersecting }) => {
      target.classList.toggle('footer-visible', isIntersecting);
      if (isIntersecting && !reduced.matches) target.classList.add('footer-entered');
    });
  }, { threshold: 0.12 });
  targets.forEach(el => observer.observe(el));
})();
