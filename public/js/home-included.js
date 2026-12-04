(() => {
  const iconMarkup = [
    '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 29c0-4 32-4 32 0l-2 10c-1 4-27 4-28 0L8 29Z"/><path d="M14 27c2-4 18-4 20 0"/><path d="M19 15c0-2 2-3.5 5-1 3-2.5 5-1 5 1 0 3-5 5-5 5s-5-2-5-5Z"/></svg>',
    '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m7 22 17-14 17 14v18a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3V22Z"/><path d="M19 30.5c0-2.2 2.3-3.7 5-1.2 2.7-2.5 5-1 5 1.2 0 3.6-5 6.2-5 6.2s-5-2.6-5-6.2Z"/></svg>',
    '<img src="/images/why-us2/icons/benefit-report.svg" alt="">',
    '<img src="/images/why-us2/icons/benefit-screening.svg" alt="">'
  ];

  const formatCopy = (scope) => {
    const heading = scope.querySelector('h2');
    if (heading && !heading.querySelector('.included-title')) {
      heading.innerHTML = '<span class="included-title">Базовый уход уже внутри.</span><span class="included-subtitle">Доплаты нужны только для&nbsp;особых задач.</span>';
    }
  };

  const decorateItems = (scope) => {
    scope.querySelectorAll('.included-list article').forEach((item, index) => {
      if (!item.querySelector('.included-icon')) {
        const icon = document.createElement('span');
        icon.className = 'included-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = iconMarkup[index] || '';
        item.insertBefore(icon, item.firstChild);
      }
      if (!item.querySelector('.included-card-copy')) {
        const copy = document.createElement('div');
        copy.className = 'included-card-copy';
        item.querySelectorAll(':scope > h3, :scope > p').forEach((node) => copy.append(node));
        item.append(copy);
      }
    });
  };

  const desktop = document.querySelector('.included-section .included-grid');
  if (!desktop) return;
  formatCopy(desktop);

  const mobile = document.querySelector('.pmh-included');
  if (mobile && !mobile.children.length) mobile.innerHTML = desktop.innerHTML;

  document.querySelectorAll('.included-section .included-grid, .pmh-included').forEach((section) => {
    formatCopy(section);
    decorateItems(section);
  });
})();
