(() => {
  const year = document.getElementById('copyright-year');
  if (year) year.textContent = String(new Date().getFullYear());
  if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const blocks = document.querySelectorAll('.feature-card, .section-heading, .intro-section, .community-panel');
  const observer = new IntersectionObserver((entries) => {
    for (const item of entries) {
      if (item.isIntersecting) {
        item.target.classList.add('is-visible');
        observer.unobserve(item.target);
      }
    }
  }, { rootMargin: '0px 0px -40px 0px', threshold: 0.08 });
  blocks.forEach((el) => { el.classList.add('reveal'); observer.observe(el); });
})();
