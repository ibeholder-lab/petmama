(() => {
  const form = document.querySelector('#order-form');
  if (!form || !window.OrderPricing) return;
  const money = new Intl.NumberFormat('ru-RU');
  const value = name => form.elements[name]?.value || '';
  const checked = name => Boolean(form.elements[name]?.checked);
  const plural = (n, one, few, many) => n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;
  function input() { return { startDate:value('startDate'), endDate:value('endDate'), visitsPerDay:value('visitsPerDay'), visitType:value('visitType'), pets:value('pets'), medicine:checked('medicine'), injections:checked('injections'), grooming:checked('grooming'), claws:checked('claws'), pickupKeys:checked('pickupKeys'), returnKeys:checked('returnKeys') }; }
  function render() {
    const result = OrderPricing.calculate(input());
    document.querySelectorAll('[data-total]').forEach(node => node.textContent = `${money.format(result.total)} ₽`);
    document.querySelectorAll('[data-days]').forEach(node => node.textContent = result.days);
    document.querySelectorAll('[data-visits]').forEach(node => node.textContent = result.visits);
    document.querySelectorAll('[data-extras]').forEach(node => node.textContent = `${money.format(result.extrasTotal)} ₽`);
    document.querySelectorAll('[data-summary]').forEach(node => node.textContent = `${result.days} ${plural(result.days,'день','дня','дней')} заботы, ${result.visits} ${plural(result.visits,'визит','визита','визитов')} по выбранному сценарию.`);
    document.querySelectorAll('[data-breakdown]').forEach(node => node.innerHTML = result.extras.map(x => `<span><b>${x.label}</b><i>+${money.format(x.amount)} ₽</i></span>`).join(''));
  }
  function conditional() {
    document.querySelectorAll('.conditional[data-for]').forEach(node => {
      const control = form.elements[node.dataset.for];
      const active = control && (control.type === 'checkbox' ? control.checked : control.value === node.dataset.value);
      node.hidden = !active;
      node.querySelectorAll('input, textarea').forEach(field => field.required = active);
    });
    document.querySelector('#metro-wrap').hidden = value('city') !== 'Москва';
  }
  form.addEventListener('input', () => { conditional(); render(); });
  form.addEventListener('change', () => { const start=form.elements.startDate,end=form.elements.endDate; if (start.value) end.min=start.value; if (end.value && start.value && end.value < start.value) end.value=start.value; conditional(); render(); });
  form.elements.phone.addEventListener('input', e => { let n=e.target.value.replace(/\D/g,'').replace(/^8/,'7').slice(0,11); if (n.startsWith('7')) n=`+7 (${n.slice(1,4)}${n.length>4?') ':''}${n.slice(4,7)}${n.length>7?'-':''}${n.slice(7,9)}${n.length>9?'-':''}${n.slice(9)}`; e.target.value=n; });
  form.addEventListener('submit', async e => { e.preventDefault(); const status=document.querySelector('.form-status'); if (!form.reportValidity()) return; const button=e.submitter || document.querySelector('[form="order-form"]'); button.disabled=true; status.textContent='Отправляем…'; try { const body=Object.fromEntries(new FormData(form)); ['medicine','injections','grooming','claws','pickupKeys','returnKeys','vetTasks'].forEach(k => body[k]=checked(k)); const response=await fetch('/api/order',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}); const data=await response.json(); if(!response.ok) throw new Error(data.error); status.textContent=data.message; form.reset(); conditional(); render(); } catch(error) { status.textContent=error.message || 'Не удалось отправить заявку.'; } finally { button.disabled=false; } });
  conditional(); render();
})();
