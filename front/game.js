'use strict';
const $ = id => document.getElementById(id);
const W = 2000, H = 800, FLOOR = 700, BAR = [1350, 1650], DRINKS = ['🍸', '🍺', '🥤'];
// Платформы: [левый край, правый край, высота верха]
const PLATFORMS = [[80, 440, 630], [480, 660, 645], [1750, 1970, 645]];

let ws, myId, scene, me, char = 0, png = null, kind = 0;
const others = new Map(), keys = { left: false, right: false };
let jumpWanted = false, swipe = 0;

/* ---------- Экран входа ---------- */
const PALETTES = [['#ff3ebf', '#3a1c71'], ['#27f5e8', '#14532d'], ['#ffd23e', '#7c2d12'], ['#9b7bff', '#1e3a8a']];
const PIXELS = ['..hhhh..', '.hhhhhh.', '.hssssh.', '.sesses.', '.ssssss.', '..ssss..', '.tttttt.', 'tttttttt',
  'stttttts', 'stttttts', '.tttttt.', '.pppppp.', '.pp..pp.', '.pp..pp.', '.pp..pp.', 'bbb..bbb'];

function sprite(i) { // пиксельная заглушка 48×96
  const c = document.createElement('canvas'); c.width = 48; c.height = 96;
  const g = c.getContext('2d'), col = { h: PALETTES[i][1], s: '#ffcf9e', e: '#111', t: PALETTES[i][0], p: '#4c5a9e', b: '#eee' };
  PIXELS.forEach((row, y) => [...row].forEach((ch, x) => {
    if (col[ch]) { g.fillStyle = col[ch]; g.fillRect(x * 6, y * 6, 6, 6); }
  }));
  return c;
}

PALETTES.forEach((_, i) => {
  const b = document.createElement('button');
  b.append(sprite(i)); b.className = i ? '' : 'on';
  b.onclick = () => {
    char = i; png = null; $('file').value = '';
    [...$('chars').children].forEach(x => x.classList.toggle('on', x === b));
  };
  $('chars').append(b);
});

// Проверка и сжатие своего PNG/JPG до 128×256
$('file').onchange = async e => {
  const f = e.target.files[0]; png = null; $('error').textContent = '';
  if (!f) return;
  try {
    if (!['image/png', 'image/jpeg'].includes(f.type) || f.size > 2 * 1024 * 1024) throw 0;
    const img = new Image(), url = URL.createObjectURL(f);
    img.src = url; await img.decode();
    const k = Math.min(1, 128 / img.width, 256 / img.height), c = document.createElement('canvas');
    c.width = Math.max(1, Math.floor(img.width * k)); c.height = Math.max(1, Math.floor(img.height * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    png = c.toDataURL('image/png');
    [...$('chars').children].forEach(x => x.classList.remove('on'));
  } catch { e.target.value = ''; $('error').textContent = 'Нужен PNG или JPG до 2 МБ'; }
};

try { $('nick').value = localStorage.getItem('nick') || ''; } catch {}

$('nick').onkeydown = e => { if (e.key === 'Enter') $('enter').click(); };

$('enter').onclick = () => {
  const nick = $('nick').value.trim();
  if (!nick) return void ($('error').textContent = 'Введите ник');
  $('enter').disabled = true;
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => send({ t: 'join', nick, char, png });
  ws.onmessage = e => onMessage(JSON.parse(e.data));
  ws.onclose = () => {
    $('enter').disabled = false;
    if (!myId) return void ($('error').textContent ||= 'Нет связи с сервером');
    myId = null;
    $('login').hidden = false; $('error').textContent = 'Связь потеряна';
    $('enter').textContent = 'Войти снова';
    $('enter').onclick = () => location.reload();
  };
};

const send = m => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));

/* ---------- Сеть ---------- */
let game, queue = []; // сообщения, пришедшие до готовности сцены

function onMessage(m) {
  if (m.t === 'err') return void ($('error').textContent = m.msg);
  if (m.t === 'welcome') {
    myId = m.id; $('login').hidden = true; $('nick').blur();
    try { localStorage.setItem('nick', $('nick').value.trim()); } catch {}
    game = new Phaser.Game({ type: Phaser.AUTO, parent: 'game', backgroundColor: '#12062b',
      scale: { mode: Phaser.Scale.RESIZE }, scene: { create() { create.call(this, m); }, update } });
    return;
  }
  if (!scene) return void queue.push(m);
  const p = m.id === myId ? me : others.get(m.id);
  if (m.t === 'join') { addPlayer(m.p); log(`${m.p.nick} в клубе`); }
  else if (m.t === 'leave') { if (p) { p.box.destroy(); others.delete(m.id); } log(`${m.nick} ушёл`); }
  else if (m.t === 'state' && p) Object.assign(p, { tx: m.x, ty: m.y, f: m.f, a: m.a });
  else if (m.t === 'chat') { log(`${m.nick}: ${m.text}`); if (p) say(p, m.text); }
  else if (m.t === 'drink' && p) {
    p.count = m.count; p.drink = m.drink;
    if (m.op === 'sip') p.sipUntil = scene.time.now + 1000;
    label(p);
  }
}

function log(text) {
  const d = document.createElement('div'); d.textContent = text;
  $('log').append(d);
  while ($('log').children.length > 5) $('log').firstChild.remove();
}

/* ---------- Сцена ---------- */
let tiles = [];

function create(welcome) {
  scene = this;
  const g = this.add.graphics();
  g.fillGradientStyle(0x12062b, 0x12062b, 0x3a1466, 0x3a1466).fillRect(0, 0, W, FLOOR);
  g.fillStyle(0x0b0418).fillRect(0, FLOOR, W, H - FLOOR);
  const box = (x, y, w, h, c) => g.fillStyle(c).fillRect(x, y, w, h);
  box(80, 630, 360, 70, 0x5b2a86); box(80, 630, 360, 6, 0xff3ebf);             // сцена
  [480, 1750].forEach((x, i) => { const w = i ? 220 : 180;                     // диваны
    box(x, 600, w, 60, 0x8a1c63); box(x, 645, w, 40, 0xc22f86); box(x + 10, 685, 20, 15, 0x555555); box(x + w - 30, 685, 20, 15, 0x555555); });
  [20, 670, 1310].forEach(x => { box(x, 540, 55, 160, 0x222233);               // колонки
    g.lineStyle(4, 0x27f5e8).strokeCircle(x + 27, 580, 16).strokeCircle(x + 27, 650, 22); });
  for (let x = 1400; x < 1620; x += 30) box(x, 530, 14, 40, [0x27f5e8, 0xffd23e, 0xff3ebf][(x - 1400) / 30 % 3]); // бутылки
  box(1390, 570, 230, 8, 0x888888); box(1380, 640, 240, 60, 0x6b3b1f); box(1370, 632, 260, 12, 0x27f5e8); // стойка
  this.add.text(1500, 480, 'БАР', { fontSize: '40px', color: '#27f5e8' }).setOrigin(0.5);

  for (let i = 0; i < 12; i++) tiles.push(this.add.rectangle(720 + i * 50, 712, 46, 22, 0xff3ebf));
  const beams = [800, 1000, 1200].map(x => this.add.triangle(x, 0, 0, 0, -110, 700, 110, 700, 0xff3ebf, 0.08).setOrigin(0));
  this.time.addEvent({ delay: 450, loop: true, callback: () => {
    const rnd = () => Phaser.Utils.Array.GetRandom([0xff3ebf, 0x27f5e8, 0xffd23e, 0x9b7bff]);
    tiles.forEach(t => t.setFillStyle(rnd()));
    beams.forEach(b => b.setFillStyle(rnd(), 0.08));
  } });

  this.hint = this.add.text(1500, 440, 'Возьми напиток', { fontSize: '22px', backgroundColor: '#000a' }).setOrigin(0.5).setDepth(5);
  welcome.players.forEach(addPlayer);
  me = welcome.id === myId ? others.get(myId) : null;
  others.delete(myId);
  me.vy = 0; me.ground = true;
  this.cameras.main.setBounds(0, 0, W, H).startFollow(me.box, false, 0.15, 0.15);
  welcome.history.forEach(h => log(`${h.nick}: ${h.text}`));
  queue.forEach(onMessage); queue = [];
}

function addPlayer(d) {
  const p = { id: d.id, nick: d.nick, tx: d.x, ty: d.y, f: d.f, a: d.a, drink: d.drink, count: d.count, sipUntil: 0 };
  p.img = scene.add.image(0, 0, '__DEFAULT').setOrigin(0.5, 1);
  const use = key => { p.img.setTexture(key); p.img.setScale(Math.min(96 / p.img.height, 96 / p.img.width)); };
  const key = 'c' + d.char;
  if (!scene.textures.exists(key)) scene.textures.addCanvas(key, sprite(d.char));
  use(key);
  if (d.img) {
    const im = new Image();
    im.onload = () => { if (p.box.active) { scene.textures.addImage(d.id, im); use(d.id); } };
    im.src = d.img;
  }
  p.glass = scene.add.text(26, -45, '', { fontSize: '24px' }).setOrigin(0.5);
  p.name = scene.add.text(0, 4, '', { fontSize: '16px', stroke: '#000', strokeThickness: 3 }).setOrigin(0.5, 0);
  p.bubble = scene.add.text(0, -106, '', { fontSize: '16px', color: '#12062b', backgroundColor: '#fff',
    padding: { x: 8, y: 5 }, align: 'center', wordWrap: { width: 220, useAdvancedWrap: true } }).setOrigin(0.5, 1).setVisible(false);
  p.box = scene.add.container(d.x, d.y, [p.img, p.glass, p.name, p.bubble]);
  others.set(d.id, p);
  label(p);
}

const label = p => p.name.setText(p.count ? `${p.nick} 🍸${p.count}` : p.nick);

function say(p, text) {
  p.bubble.setText(text).setVisible(true);
  p.timer?.remove();
  p.timer = scene.time.delayedCall(6000, () => p.bubble.active && p.bubble.setVisible(false));
}

/* ---------- Игровой цикл ---------- */
let lastZoom = 0;

function update(time, delta) {
  const dt = Math.min(delta / 1000, 0.05), cam = this.cameras.main;
  const zoom = Math.max(this.scale.height / H, this.scale.width / W, 0.6);
  if (zoom !== lastZoom) cam.setZoom(lastZoom = zoom);

  // Движение своего персонажа
  const dir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0) || swipe;
  me.box.x = Phaser.Math.Clamp(me.box.x + dir * 320 * dt, 30, W - 30);
  if (jumpWanted && me.ground) { me.vy = -620; me.ground = false; }
  jumpWanted = false;
  const prev = me.box.y;
  me.vy += 1600 * dt;
  let y = prev + me.vy * dt;
  me.ground = false;
  if (me.vy >= 0) {
    for (const [a, b, top] of PLATFORMS)
      if (me.box.x > a && me.box.x < b && prev <= top && y >= top) { y = top; me.vy = 0; me.ground = true; }
    if (y >= FLOOR) { y = FLOOR; me.vy = 0; me.ground = true; }
  }
  me.box.y = y;
  if (dir) me.f = dir < 0;
  me.a = !!dir;

  for (const p of [me, ...others.values()]) {
    if (p !== me) { // интерполяция: плавно догоняем
      const k = Math.min(1, dt * 12);
      p.box.x += (p.tx - p.box.x) * k; p.box.y += (p.ty - p.box.y) * k;
    }
    p.img.setFlipX(p.f).y = Math.sin(time / (p.a ? 70 : 300)) * (p.a ? 4 : 2) - 2;
    const sip = p.sipUntil > time ? Math.sin((1 - (p.sipUntil - time) / 1000) * Math.PI) : 0;
    const side = p.f ? -1 : 1;
    p.glass.setText(sip ? '🥂' : p.drink === null ? '' : DRINKS[p.drink]);
    p.glass.setPosition(side * (26 - 18 * sip), -45 - 25 * sip).setAngle(-side * 45 * sip);
    // Пузырь и ник читаемы при любом масштабе и не выходят за экран
    const s = Math.max(1, 0.9 / zoom);
    p.name.setScale(s); p.bubble.setScale(s);
    const half = p.bubble.displayWidth / 2, v = cam.worldView;
    p.bubble.x = half * 2 < v.width ? Phaser.Math.Clamp(p.box.x, v.x + half, v.right - half) - p.box.x : 0;
  }

  const inBar = me.box.x >= BAR[0] && me.box.x <= BAR[1] && me.drink === null;
  this.hint.setVisible(inBar);
  $('drink').classList.toggle('ready', inBar || me.drink !== null);
  $('drink').textContent = DRINKS[me.drink ?? kind];
}

// Отправка позиции ~16 раз в секунду
setInterval(() => me && myId && send({ t: 'state', x: Math.round(me.box.x), y: Math.round(me.box.y), f: me.f, a: me.a }), 60);

// Вкладка скрыта дольше 5 секунд — выходим из клуба
let away;
document.addEventListener('visibilitychange', () => {
  clearTimeout(away); release();
  if (document.hidden) away = setTimeout(() => ws?.close(), 5000);
});

/* ---------- Управление ---------- */
function drink() {
  if (!me || !myId) return;
  send(me.drink === null ? { t: 'drink', op: 'take', kind } : { t: 'drink', op: 'sip' });
}
function release() { keys.left = keys.right = false; swipe = 0; }
addEventListener('blur', release);

const KEYMAP = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
addEventListener('keydown', e => {
  if (!myId || e.target.tagName === 'INPUT') return;
  if (KEYMAP[e.code]) keys[KEYMAP[e.code]] = true;
  if (['Space', 'ArrowUp', 'KeyW'].includes(e.code)) { e.preventDefault(); if (!e.repeat) jumpWanted = true; }
  if (e.code === 'KeyE' && !e.repeat) drink();
  if (/^Digit[123]$/.test(e.code)) kind = e.code.slice(-1) - 1;
  if (e.code === 'Enter') { e.preventDefault(); openChat(); }
});
addEventListener('keyup', e => { if (KEYMAP[e.code]) keys[KEYMAP[e.code]] = false; });

// Сенсорная кнопка с поддержкой мультитача
function hold(id, down, up = () => {}) {
  const b = $(id);
  b.onpointerdown = e => { e.preventDefault(); b.setPointerCapture(e.pointerId); down(); };
  b.onpointerup = () => up(true);
  b.onpointercancel = () => up(false);
}
hold('left', () => keys.left = true, () => keys.left = false);
hold('right', () => keys.right = true, () => keys.right = false);
hold('jump', () => jumpWanted = true);

// Напиток: короткое нажатие — взять/пить, долгое — выбор
let press, long;
hold('drink', () => { long = false; press = setTimeout(() => { long = true; $('picker').hidden = false; }, 500); },
  ok => { clearTimeout(press); if (ok && !long) drink(); });
$('picker').onclick = e => { if (e.target.dataset.k) { kind = +e.target.dataset.k; $('picker').hidden = true; } };

// Свайп: ведёт персонажа, пока палец на экране
let sx = null;
$('game').onpointerdown = e => { sx = e.clientX; $('picker').hidden = true; $('game').setPointerCapture(e.pointerId); };
$('game').onpointermove = e => { if (sx !== null && Math.abs(e.clientX - sx) > 30) swipe = Math.sign(e.clientX - sx); };
$('game').onpointerup = $('game').onpointercancel = () => { sx = null; swipe = 0; };
document.addEventListener('contextmenu', e => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });

/* ---------- Чат ---------- */
function openChat() { release(); $('chatbox').hidden = false; $('msg').focus(); }
function closeChat() { $('msg').blur(); $('chatbox').hidden = true; scrollTo(0, 0); }
let lastSent = 0;
function sendChat() {
  const text = $('msg').value.trim();
  if (text && Date.now() - lastSent < 2100) return; // слишком часто: текст остаётся в поле
  if (text) { send({ t: 'chat', text }); lastSent = Date.now(); }
  $('msg').value = ''; closeChat();
}
$('chat').onclick = () => $('chatbox').hidden ? openChat() : closeChat();
$('send').onclick = sendChat;
$('msg').onkeydown = e => { if (e.key === 'Enter') { e.stopPropagation(); sendChat(); } if (e.key === 'Escape') closeChat(); };

/* ---------- Музыка: синтезируется в браузере, запуск только по нажатию ---------- */
let audio, beat = 0, loop;
function tone(type, from, to, len, vol) {
  const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
  o.type = type;
  o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
  o.connect(g).connect(audio.destination); o.start(t); o.stop(t + len);
}
$('music').onclick = () => {
  if (loop) { clearInterval(loop); loop = null; return void ($('music').textContent = '🔇'); }
  audio ||= new (window.AudioContext || window.webkitAudioContext)();
  audio.resume();
  $('music').textContent = '🔊';
  loop = setInterval(() => {
    if (beat % 2 === 0) tone('sine', 150, 40, 0.2, 0.5);          // бочка
    else tone('square', 6000, 5000, 0.04, 0.04);                  // хэт
    if (beat % 4 === 3) tone('sawtooth', [55, 65, 49, 73][(beat >> 2) % 4], 50, 0.2, 0.15); // бас
    beat++;
  }, 240);
};
