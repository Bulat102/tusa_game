'use strict';
const $ = id => document.getElementById(id);
const W = 2000, H = 800, FLOOR = 700, BAR = [1350, 1650], DRINKS = ['🍸', '🍺', '🥤'];
// Платформы: [левый край, правый край, высота верха]
const SCR = { x: 740, y: 330, w: 520, h: 280 };
const PLATFORMS = [[20, 75, 590], [670, 725, 590], [1310, 1365, 590], [80, 440, 630], [480, 660, 645], [1750, 1970, 645]];

let ws, myId, scene, me, char = 0, png = null, kind = 0;
const others = new Map(), keys = { left: false, right: false };
let jumpWanted = false, swipe = 0;

/* ---------- Экран входа ---------- */
const HEAD = ['..hhhh..', '.hhhhhh.', '.hssssh.', '.sesses.', '.ssssss.', '..ssss..'];
const MAN = [...HEAD, '.tttttt.', 'tttttttt', 'stttttts', 'stttttts', '.tttttt.', '.pppppp.', '.pp..pp.', '.pp..pp.', '.pp..pp.', 'bbb..bbb'];
const WOMAN = ['..hhhh..', '.hhhhhh.', 'hhsssshh', 'hsessesh', 'hsssssSh', 'hhsssshh', 'hhtttthh', 'hhtttthh', 'stttttts', 's.tttt.s',
  '.tttttt.', 'tttttttt', 'tttttttt', '..s..s..', '..s..s..', '.bb..bb.'];

function sprite(i, hair, cloth) { // 0 — парень, 1 — девушка
  const c = document.createElement('canvas'); c.width = 48; c.height = 96;
  const g = c.getContext('2d'), col = { h: hair, s: '#ffcf9e', S: '#ffcf9e', e: '#111', t: cloth, p: '#4c5a9e', b: '#eee' };
  (i ? WOMAN : MAN).forEach((row, y) => [...row].forEach((ch, x) => {
    if (col[ch]) { g.fillStyle = col[ch]; g.fillRect(x * 6, y * 6, 6, 6); }
  }));
  return c;
}

const pickChar = i => { char = i; [...$('chars').children].forEach((b, n) => b.classList.toggle('on', n === i)); };
function preview() {
  $('chars').replaceChildren(...[0, 1].map(i => {
    const b = document.createElement('button');
    b.append(sprite(i, $('hair').value, $('cloth').value), i ? ' Девушка' : ' Парень');
    b.onclick = () => { png = null; $('file').value = ''; pickChar(i); };
    return b;
  }));
  if (!png) pickChar(char);
}
$('hair').oninput = $('cloth').oninput = preview;
preview();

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

let perms = { chat: false, music: false, screen: false, gravity: true };
let kicked = false, token = null, dancing = false;
try { token = sessionStorage.getItem('token'); } catch {}

$('enter').onclick = () => {
  const nick = $('nick').value.trim();
  if (!nick) return void ($('error').textContent = 'Введите ник');
  $('enter').disabled = true;
  kicked = false;
  connect(nick);
};

function connect(nick) {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => send({ t: 'join', nick, char, png, token, hair: $('hair').value, cloth: $('cloth').value });
  ws.onmessage = e => onMessage(JSON.parse(e.data));
  ws.onclose = () => {
    $('enter').disabled = false;
    if (myId && !kicked) return void setTimeout(() => connect(nick), 2000); // переподключаемся
    if (!myId) $('error').textContent ||= 'Нет связи с сервером';
  };
}

const send = m => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));

/* ---------- Сеть ---------- */
let game, queue = []; // сообщения, пришедшие до готовности сцены

function onMessage(m) {
  if (m.t === 'err') return void ($('error').textContent = m.msg);
  if (m.t === 'kick') {
    kicked = true; token = null;
    try { sessionStorage.removeItem('token'); } catch {}
    alert('Вас отключил администратор'); return void location.reload();
  }
  if (m.t === 'welcome') {
    myId = m.id; token = m.token;
    applyPerms(m.perms);
    try { sessionStorage.setItem('token', token); } catch {}
    if (game) return void (scene && resync(m)); $('login').hidden = true; $('nick').blur();
    try { localStorage.setItem('nick', $('nick').value.trim()); } catch {}
    game = new Phaser.Game({ type: Phaser.AUTO, parent: 'game', backgroundColor: '#12062b',
      transparent: true, scale: { mode: Phaser.Scale.RESIZE }, scene: { create() { create.call(this, m); }, update } });
    return;
  }
  if (!scene) return void queue.push(m);
  if (m.t === 'perms') return applyPerms(m.perms);
  if (m.t === 'screen') return showScreen(m.url);
  if (m.t === 'track') return setTrack(m);
  const p = m.id === myId ? me : others.get(m.id);
  if (m.t === 'join') { if (!others.has(m.p.id)) addPlayer(m.p); log(`${m.p.nick} в клубе`); }
  else if (m.t === 'leave') { if (p) { p.box.destroy(); others.delete(m.id); } log(`${m.nick} ушёл`); }
  else if (m.t === 'state' && p) Object.assign(p, { tx: m.x, ty: m.y, f: m.f, a: m.a, d: m.d });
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
  g.fillStyle(0x241045).fillRect(0, 0, W, SCR.y).fillRect(0, SCR.y, SCR.x, SCR.h)
    .fillRect(SCR.x + SCR.w, SCR.y, W - SCR.x - SCR.w, SCR.h).fillRect(0, SCR.y + SCR.h, W, FLOOR - SCR.y - SCR.h);
  g.lineStyle(6, 0x9b7bff).strokeRect(SCR.x, SCR.y, SCR.w, SCR.h);
  g.fillStyle(0x0b0418).fillRect(0, FLOOR, W, H - FLOOR);
  const box = (x, y, w, h, c) => g.fillStyle(c).fillRect(x, y, w, h);
  box(80, 630, 360, 70, 0x5b2a86); box(80, 630, 360, 6, 0xff3ebf);             // сцена
  [480, 1750].forEach((x, i) => { const w = i ? 220 : 180;                     // диваны
    box(x, 600, w, 60, 0x8a1c63); box(x, 645, w, 40, 0xc22f86); box(x + 10, 685, 20, 15, 0x555555); box(x + w - 30, 685, 20, 15, 0x555555); });
  [20, 670, 1310].forEach(x => { box(x, 590, 55, 110, 0x222233); box(x, 590, 55, 5, 0x27f5e8);  // колонки
    g.lineStyle(4, 0x27f5e8).strokeCircle(x + 27, 620, 14).strokeCircle(x + 27, 668, 20); });
  box(200, 580, 130, 50, 0x333344); box(215, 588, 30, 30, 0x27f5e8); box(285, 588, 30, 30, 0xff3ebf);  // пульт диджея
  this.add.text(265, 555, 'DJ', { fontSize: '30px' }).setOrigin(0.5);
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
  showScreen(welcome.screen); queue.forEach(onMessage); queue = [];
}

function resync(m) { // после переподключения обновляем остальных, себя не двигаем
  others.forEach(p => p.box.destroy()); others.clear();
  for (const d of m.players) if (d.id !== m.id) addPlayer(d);
  me.id = m.id; showScreen(m.screen);
}

function addPlayer(d) {
  const p = { id: d.id, nick: d.nick, tx: d.x, ty: d.y, f: d.f, a: d.a, d: d.d, drink: d.drink, count: d.count, sipUntil: 0 };
  p.img = scene.add.image(0, 0, '__DEFAULT').setOrigin(0.5, 1);
  const use = key => { p.img.setTexture(key); p.img.setScale(Math.min(96 / p.img.height, 96 / p.img.width)); };
  const key = 'c' + d.char + d.hair + d.cloth;
  if (!scene.textures.exists(key)) scene.textures.addCanvas(key, sprite(d.char, d.hair, d.cloth));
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
  p.frame = scene.add.rectangle(0, -106, 10, 10).setStrokeStyle(2, 0x000000).setOrigin(0.5, 1).setVisible(false);
  p.box = scene.add.container(d.x, d.y, [p.img, p.glass, p.name, p.bubble, p.frame]);
  others.set(d.id, p);
  label(p);
}

const label = p => p.name.setText(p.count ? `${p.nick} 🍸${p.count}` : p.nick);

function say(p, text) {
  p.bubble.setText(text).setVisible(true);
  p.frame.setSize(p.bubble.width, p.bubble.height).setVisible(true);
  p.timer?.remove();
  p.timer = scene.time.delayedCall(6000, () => { if (p.bubble.active) { p.bubble.setVisible(false); p.frame.setVisible(false); } });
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
  if (dir || jumpWanted) dancing = false;
  me.d = dancing;
  if (jumpWanted && (me.ground || !perms.gravity)) { me.vy = -620; me.ground = false; }
  jumpWanted = false;
  const prev = me.box.y;
  me.vy += 1600 * dt;
  if (!perms.gravity) me.vy = Math.min(me.vy, 0); // без гравитации только вверх и зависаем
  let y = prev + me.vy * dt;
  me.ground = false;
  if (me.vy >= 0) {
    for (const [a, b, top] of PLATFORMS)
      if (me.box.x > a && me.box.x < b && prev <= top && y >= top) { y = top; me.vy = 0; me.ground = true; }
    if (y >= FLOOR) { y = FLOOR; me.vy = 0; me.ground = true; }
  }
  if (y < 110) { y = 110; me.vy = 0; } // потолок
  me.box.y = y;
  if (dir) me.f = dir < 0;
  me.a = !!dir;

  for (const p of [me, ...others.values()]) {
    if (p !== me) { // интерполяция: плавно догоняем
      const k = Math.min(1, dt * 12);
      p.box.x += (p.tx - p.box.x) * k; p.box.y += (p.ty - p.box.y) * k;
    }
    p.img.setFlipX(p.f).y = Math.sin(time / (p.a ? 70 : 300)) * (p.a ? 4 : 2) - 2;
    const beat = time / 160;
    p.img.angle = p.d ? Math.sin(beat) * 15 : 0;
    p.img.x = p.d ? Math.sin(beat / 2) * 10 : 0;
    if (p.d) { p.img.y = -Math.abs(Math.sin(beat)) * 14; p.img.setFlipX(Math.sin(beat / 4) > 0); }
    const sip = p.sipUntil > time ? Math.sin((1 - (p.sipUntil - time) / 1000) * Math.PI) : 0;
    const side = p.f ? -1 : 1;
    p.glass.setText(sip ? '🥂' : p.drink === null ? '' : DRINKS[p.drink]);
    p.glass.setPosition(side * (26 - 18 * sip), -45 - 25 * sip).setAngle(-side * 45 * sip);
    // Пузырь и ник читаемы при любом масштабе и не выходят за экран
    const s = Math.max(1, 0.9 / zoom);
    p.name.setScale(s); p.bubble.setScale(s);
    const half = p.bubble.displayWidth / 2, v = cam.worldView;
    p.bubble.x = p === me && half * 2 < v.width ? Phaser.Math.Clamp(p.box.x, v.x + half, v.right - half) - p.box.x : 0;
    p.frame.setScale(s).x = p.bubble.x;
  }

  const atDj = me.box.x >= 80 && me.box.x <= 440;
  $('dj').hidden = !atDj || !perms.music;
  if (!atDj || !perms.music) $('songs').hidden = true;
  const v = cam.worldView, st = $('proj').style;
  Object.assign(st, { left: (SCR.x - v.x) * zoom + 'px', top: (SCR.y - v.y) * zoom + 'px', width: SCR.w * zoom + 'px', height: SCR.h * zoom + 'px' });
  const inBar = me.box.x >= BAR[0] && me.box.x <= BAR[1] && me.drink === null;
  this.hint.setVisible(inBar);
  $('drink').classList.toggle('ready', inBar || me.drink !== null);
  $('drink').textContent = DRINKS[me.drink ?? kind];
}

// Отправка позиции ~16 раз в секунду
setInterval(() => me && myId && send({ t: 'state', x: Math.round(me.box.x), y: Math.round(me.box.y), f: me.f, a: me.a, d: me.d }), 60);

// Вкладка скрыта дольше 3 минут — выходим из клуба
let away;
document.addEventListener('visibilitychange', () => {
  clearTimeout(away); release();
  if (document.hidden) away = setTimeout(() => {
    kicked = true; send({ t: 'bye' });
    try { sessionStorage.removeItem('token'); } catch {}
    setTimeout(() => location.reload(), 500);
  }, 180000);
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
  if (e.code === 'KeyF' && !e.repeat) dancing = !dancing;
  if (e.code === 'Enter') { e.preventDefault(); openChat(); }
});
addEventListener('keyup', e => { if (KEYMAP[e.code]) keys[KEYMAP[e.code]] = false; });

// Сенсорная кнопка с поддержкой мультитача
function hold(id, down, up = () => {}) {
  const b = $(id);
  b.onpointerdown = e => { e.preventDefault(); b.setPointerCapture(e.pointerId); down(); };
  b.onpointerup = () => up(true);
  b.onpointercancel = b.onlostpointercapture = () => up(false);
  b.ontouchstart = e => e.preventDefault(); // без системных жестов и зума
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
function openChat() { if (!perms.chat) return; release(); $('chatbox').hidden = false; $('msg').focus(); }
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

/* ---------- Танец, диджей, проектор ---------- */
$('dance').onclick = () => dancing = !dancing;

let songs = [], track = null, trackStart = 0, sound = false;
const audio = new Audio();
audio.loop = true;
fetch('settings.json', { cache: 'no-store' }).then(r => r.json()).then(j => {
  songs = j.songs.slice(0, 10);
  $('songs').replaceChildren(...songs.map((song, i) => {
    const b = document.createElement('button');
    b.textContent = song.title;
    b.onclick = () => { send({ t: 'track', i }); $('songs').hidden = true; if (!sound) toggleSound(); };
    return b;
  }));
  play();
}).catch(() => log('Ошибка в settings.json'));

function play() {
  const song = songs[track];
  if (!sound || !song) return void audio.pause();
  const src = 'music/' + encodeURIComponent(song.file);
  if (!audio.src.endsWith(src)) audio.src = src;
  audio.onloadedmetadata = seek;
  if (audio.readyState) seek();
  audio.play().catch(() => {});
}
const seek = () => { if (audio.duration) audio.currentTime = (Date.now() - trackStart) / 1000 % audio.duration; };
function setTrack(m) {
  track = m.i; trackStart = Date.now() - m.at * 1000;
  if (songs[track]) log('🎵 ' + songs[track].title);
  play();
}
function toggleSound() {
  sound = !sound;
  $('music').textContent = sound ? '🔊' : '🔇';
  if (sound && track === null) audio.play().catch(() => {});
  play();
}
$('music').onclick = toggleSound;
$('dj').onclick = () => $('songs').hidden = !$('songs').hidden;

function applyPerms(p) { // права, выданные администратором
  perms = p;
  $('show').hidden = !p.screen;
  $('chat').hidden = !p.chat;
  if (!p.chat) closeChat();
  if (!p.music) $('songs').hidden = true;
}

function showScreen(url) {
  $('proj').hidden = !url;
  if (url) $('proj').src = url;
}
// Сжимаем под проектор (вдвое больше его размера, чтобы было чётко); GIF не трогаем — пропадёт анимация
async function shrink(f) {
  const img = new Image(), url = URL.createObjectURL(f);
  try {
    img.src = url; await img.decode();
    const k = Math.min(1, SCR.w * 2 / img.width, SCR.h * 2 / img.height), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok, fail) => c.toBlob(b => b ? ok(b) : fail(), f.type, 0.85));
  } finally { URL.revokeObjectURL(url); }
}

$('show').onclick = () => $('screenfile').click();
$('screenfile').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const gif = f.type === 'image/gif';
  if (f.size > (gif ? 3 : 10) * 1024 * 1024 || !/^image\/(png|jpeg|gif)$/.test(f.type)) return log('Нужен JPG/PNG до 10 МБ или GIF до 3 МБ');
  let body = f;
  if (!gif) try { body = await shrink(f); } catch { return log('Не удалось прочитать картинку'); }
  const r = await fetch('/api/screen', { method: 'POST', headers: { 'x-token': token }, body }).catch(() => null);
  if (!r?.ok) log('Не удалось загрузить картинку');
};
