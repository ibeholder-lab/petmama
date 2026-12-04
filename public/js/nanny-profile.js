(() => {
  const dialog = document.querySelector('.nanny-gallery-dialog');
  if (!dialog) return;
  const image = dialog.querySelector('img');
  let activeGroup = [], activeIndex = 0, opener, scrollX = 0, scrollY = 0;
  const lockPage = () => {
    scrollX = window.scrollX;
    scrollY = window.scrollY;
    document.body.style.setProperty('--nanny-gallery-scroll-y', `-${scrollY}px`);
    document.body.classList.add('nanny-gallery-open');
  };
  const unlockPage = () => {
    document.body.classList.remove('nanny-gallery-open');
    document.body.style.removeProperty('--nanny-gallery-scroll-y');
    window.scrollTo(scrollX, scrollY);
  };
  const close = () => { if (dialog.open) dialog.close(); };
  const show = index => {
    if (!activeGroup.length) return;
    activeIndex = ((index % activeGroup.length) + activeGroup.length) % activeGroup.length;
    const item = activeGroup[activeIndex];
    if (!item) return;
    image.src = item.dataset.nannyPhoto;
    image.alt = item.querySelector('img')?.alt || 'Фотография няни';
    dialog.querySelector('.nanny-gallery-prev').hidden = dialog.querySelector('.nanny-gallery-next').hidden = activeGroup.length < 2;
  };
  const open = button => {
    const gallery = button?.dataset?.nannyGallery;
    if (!gallery) return;
    activeGroup = [...document.querySelectorAll(`[data-nanny-photo][data-nanny-gallery="${gallery}"]`)].filter(item => item.dataset.nannyPhoto);
    const index = activeGroup.indexOf(button);
    if (index < 0) return;
    opener = button;
    show(index);
    lockPage();
    dialog.showModal();
    dialog.querySelector('.nanny-gallery-close').focus({ preventScroll: true });
  };
  document.querySelectorAll('[data-nanny-photo]').forEach(button => button.addEventListener('click', () => open(button)));
  document.querySelectorAll('[data-nanny-gallery-more]').forEach(button => button.addEventListener('click', () => { const firstHidden = document.querySelector(`[data-nanny-gallery-source="${button.dataset.nannyGalleryMore}"] [data-nanny-photo]`); if (firstHidden) open(firstHidden); }));
  dialog.querySelector('.nanny-gallery-close')?.addEventListener('click', close);
  dialog.querySelector('.nanny-gallery-prev')?.addEventListener('click', () => show(activeIndex - 1));
  dialog.querySelector('.nanny-gallery-next')?.addEventListener('click', () => show(activeIndex + 1));
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
  dialog.addEventListener('close', () => { unlockPage(); opener?.focus({ preventScroll: true }); });
  const updateReviewOverflow = review => { const text = review.querySelector(".nanny-review-text"), button = review.querySelector(".nanny-review-more"); if (!text || !button || review.classList.contains("is-expanded")) return; button.hidden = text.scrollHeight <= text.clientHeight + 1; };
  const reviewOverflowObserver = typeof ResizeObserver === "function" ? new ResizeObserver(entries => entries.forEach(({ target }) => updateReviewOverflow(target.closest(".nanny-review")))) : null;
  document.querySelectorAll(".nanny-review").forEach(review => { const text = review.querySelector(".nanny-review-text"), button = review.querySelector(".nanny-review-more"); if (!text || !button) return; updateReviewOverflow(review); reviewOverflowObserver?.observe(text); button.addEventListener("click", () => { const expanded = review.classList.toggle("is-expanded"); button.setAttribute("aria-expanded", String(expanded)); button.textContent = expanded ? String.fromCharCode(1057,1074,1077,1088,1085,1091,1090,1100) : String.fromCharCode(1063,1080,1090,1072,1090,1100,32,1087,1086,1083,1085,1086,1089,1090,1100,1102); if (!expanded) updateReviewOverflow(review); }); });
  if (!reviewOverflowObserver) window.addEventListener("resize", () => document.querySelectorAll(".nanny-review").forEach(updateReviewOverflow));
const contents = document.querySelector(".nanny-profile-contents");
if (contents) contents.addEventListener("click", event => { const link = event.target.closest('a[href^=\"#\"]'); const target = link && document.querySelector(link.getAttribute("href")); if (!target) return; event.preventDefault(); target.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); history.pushState(null, "", link.getAttribute("href")); });
})();
