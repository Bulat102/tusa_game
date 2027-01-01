'use strict';
// Лендинг до начала сбора. Время — startAt в settings.json (обязательно с часовым поясом)
(async () => {
  const landing = document.getElementById('landing');
  let start, offset = 0;
  try {
    const r = await fetch('settings.json', { cache: 'no-store' });
    start = Date.parse((await r.json()).startAt);
    const server = Date.parse(r.headers.get('date')); // не зависим от неверных часов устройства
    if (server) offset = server - Date.now();
  } catch {}
  if (!start || new URLSearchParams(location.search).has('preview')) return void (landing.hidden = true);
  // дата показывается в часовом поясе игрока
  document.getElementById('when').textContent = new Date(start).toLocaleString('ru-RU',
    { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
  const tick = () => {
    const left = Math.ceil((start - Date.now() - offset) / 1000);
    if (left <= 0) { landing.hidden = true; return; }
    const two = n => String(n).padStart(2, '0'), d = Math.floor(left / 86400);
    document.getElementById('count').textContent =
      (d ? d + ' д ' : '') + [left / 3600 % 24, left / 60 % 60, left % 60].map(n => two(Math.floor(n))).join(':');
    setTimeout(tick, 500);
  };
  tick();
})();
