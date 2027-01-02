"""Сервер клуба: только ретранслирует состояние, физику считает клиент."""
import asyncio, base64, binascii, json, math, time, uuid
from collections import deque
from pathlib import Path

import re
from fastapi import FastAPI, WebSocket, Request, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent.parent
UPLOADS = ROOT / "uploads"
UPLOADS.mkdir(exist_ok=True)

MAX_PLAYERS = 20
TIMEOUT = 10           # тишина, после которой сокет считается потерянным
GRACE = 180            # 3 минуты ждём возвращения игрока
PASSWORD = "12345"
started = time.time()
defaults = {"chat": False, "music": False, "screen": False}  # права для всех новых игроков
stats = {"messages": 0, "joins": 0, "kicks": 0}
room = {"track": None, "since": 0, "screen": None}
BAR = (1350, 1650)     # зона бара (как в game.js)

app = FastAPI()
players = {}           # id -> {"data": публичные данные, "q": очередь отправки, ...}
history = deque(maxlen=20)
chat_log = deque(maxlen=100)  # журнал для админки


def send(p, msg):
    """Кладёт сообщение в очередь; у медленного клиента пропускаем позиции."""
    if msg["t"] == "state" and p["q"].qsize() > 100:
        return
    if p["q"].qsize() < 500:
        p["q"].put_nowait(msg)


def broadcast(msg, skip=None):
    for pid, p in players.items():
        if pid != skip:
            send(p, msg)


async def writer(ws, q):
    """Единственный отправитель в сокет: медленный клиент не тормозит остальных."""
    try:
        while True:
            await ws.send_json(await q.get())
    except Exception:
        pass


def num(v, lo, hi):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v:
        raise ValueError("не число")
    return max(lo, min(hi, v))


def save_png(data_url, pid):
    """Проверяет и сохраняет уже ужатый клиентом PNG. Возвращает URL или None."""
    prefix = "data:image/png;base64,"
    if not isinstance(data_url, str) or not data_url.startswith(prefix):
        return None
    try:
        raw = base64.b64decode(data_url[len(prefix):], validate=True)
    except (binascii.Error, ValueError):
        return None
    if len(raw) > 200_000 or raw[:8] != b"\x89PNG\r\n\x1a\n" or len(raw) < 24:
        return None
    w, h = int.from_bytes(raw[16:20], "big"), int.from_bytes(raw[20:24], "big")
    if not (0 < w <= 128 and 0 < h <= 256):
        return None
    (UPLOADS / f"{pid}.png").write_bytes(raw)
    return f"/uploads/{pid}.png"


async def recv(ws, timeout):
    """Читает JSON-объект; кривые данные превращаются в пустой словарь."""
    raw = await asyncio.wait_for(ws.receive(), timeout)
    if raw["type"] == "websocket.disconnect":
        raise ConnectionError
    text = raw.get("text")
    if text is None or len(text) > 300_000:
        return {}
    try:
        m = json.loads(text)
    except (ValueError, RecursionError):
        return {}
    return m if isinstance(m, dict) else {}


def handle(pid, m):
    p = players[pid]
    d, now = p["data"], time.monotonic()
    t = m.get("t")
    if t == "state":
        d.update(x=num(m.get("x"), 0, 2000), y=num(m.get("y"), 0, 800),
                 f=m.get("f") is True, a=m.get("a") is True, d=m.get("d") is True)
        broadcast({"t": "state", "id": pid, **{k: d[k] for k in "xyfad"}}, skip=pid)
    elif t == "chat" and isinstance(m.get("text"), str):
        text = m["text"].strip()[:100]
        if not p["perms"]["chat"] or not text or now - p["chat_at"] < 2:
            return
        p["chat_at"] = now
        item = {"t": "chat", "id": pid, "nick": d["nick"], "text": text}
        history.append(item)
        chat_log.append({"at": time.time(), "nick": d["nick"], "text": text})
        broadcast(item)
    elif t == "track" and type(m.get("i")) is int and 0 <= m["i"] < 10:
        if p["perms"]["music"] and 80 <= d["x"] <= 440:
            room.update(track=m["i"], since=time.time())
            broadcast(track_msg())
    elif t == "drink":
        if m.get("op") == "take":
            if not BAR[0] <= d["x"] <= BAR[1] or now - p["take_at"] < 10 or type(m.get("kind")) is not int or m["kind"] not in (0, 1, 2):
                return
            p["take_at"] = now
            d["drink"] = m["kind"]
        elif m.get("op") == "sip" and d["drink"] is not None:
            d["drink"] = None
            d["count"] += 1
        else:
            return
        broadcast({"t": "drink", "id": pid, "op": m["op"], "drink": d["drink"], "count": d["count"]})


def track_msg():
    return {"t": "track", "i": room["track"], "at": time.time() - room["since"]}


def remove(pid):
    p = players.pop(pid, None)
    if p:
        broadcast({"t": "leave", "id": pid, "nick": p["data"]["nick"]})
        (UPLOADS / f"{pid}.png").unlink(missing_ok=True)


async def drop_later(pid):
    await asyncio.sleep(GRACE)
    remove(pid)


def color(v, default):
    return v if isinstance(v, str) and re.fullmatch("#[0-9a-fA-F]{6}", v) else default


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()
    pid, task = None, None
    try:
        m = await recv(ws, 15)
        if m.get("t") != "join":
            return
        token = m.get("token")
        pid = next((i for i, p in players.items() if p["token"] == token), None)
        if pid:  # возвращение того же игрока
            p = players[pid]
            if p["drop"]:
                p["drop"].cancel()
        else:
            nick = m.get("nick")
            nick = " ".join(nick.split())[:14] if isinstance(nick, str) else ""
            taken = {p["data"]["nick"].lower() for p in players.values()}
            error = None if nick else "Введите ник"
            if nick.lower() in taken:
                n = 2
                while f"{nick}{n}".lower() in taken:
                    n += 1
                error = f"Ник занят. Попробуйте «{nick}{n}»"
            elif len(players) >= MAX_PLAYERS:
                error = "Клуб полон"
            if error:
                await ws.send_json({"t": "err", "msg": error})
                return
            pid = uuid.uuid4().hex[:8]
            data = {"id": pid, "nick": nick, "char": 1 if m.get("char") == 1 else 0,
                    "hair": color(m.get("hair"), "#3a1c71"), "cloth": color(m.get("cloth"), "#ff3ebf"),
                    "img": save_png(m.get("png"), pid), "x": 1000, "y": 700,
                    "f": False, "a": False, "d": False, "drink": None, "count": 0}
            p = players[pid] = {"data": data, "token": uuid.uuid4().hex, "chat_at": 0,
                                "take_at": -10, "since": time.time(),
                                "perms": {**defaults, "gravity": True}}
            stats["joins"] += 1
            p["q"] = asyncio.Queue()
            broadcast({"t": "join", "p": data}, skip=pid)
        p["q"], p["ws"], p["drop"] = asyncio.Queue(), ws, None
        task = asyncio.create_task(writer(ws, p["q"]))
        send(p, {"t": "welcome", "id": pid, "token": p["token"], "history": list(history),
                 "screen": room["screen"], "perms": p["perms"], "players": [o["data"] for o in players.values()]})
        if room["track"] is not None:
            send(p, track_msg())
        while pid in players and players[pid]["ws"] is ws:
            m = await recv(ws, TIMEOUT)
            stats["messages"] += 1
            if m.get("t") == "bye":
                remove(pid)
            elif pid in players:
                try:
                    handle(pid, m)
                except ValueError:
                    pass
    except Exception:
        pass
    finally:
        if task:
            await asyncio.sleep(0.2)  # даём уйти последним сообщениям
            task.cancel()
        p = players.get(pid)
        if p and p.get("ws") is ws:
            p["ws"], p["drop"] = None, asyncio.create_task(drop_later(pid))
        try:
            await ws.close()
        except Exception:
            pass


@app.post("/api/screen")
async def screen(request: Request):
    """Картинка на проектор: только от игрока, до 3 МБ (JPG и PNG клиент присылает уже сжатыми)."""
    token = request.headers.get("x-token")
    if not any(p["token"] == token and p["perms"]["screen"] for p in players.values()):
        raise HTTPException(403)
    raw = b""
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > 3 * 1024 * 1024:
            raise HTTPException(413)
    kinds = {b"\x89PNG": "png", b"\xff\xd8\xff": "jpg", b"GIF8": "gif"}
    ext = next((e for k, e in kinds.items() if raw.startswith(k)), None)
    if not ext:
        raise HTTPException(415)
    for old in UPLOADS.glob("screen_*"):
        old.unlink(missing_ok=True)
    name = f"screen_{uuid.uuid4().hex[:8]}.{ext}"
    (UPLOADS / name).write_bytes(raw)
    room["screen"] = f"/uploads/{name}"
    broadcast({"t": "screen", "url": room["screen"]})
    return {"ok": True}


def check(request):
    if request.headers.get("x-password") != PASSWORD:
        raise HTTPException(401)


@app.get("/admin")
def admin_page():
    return FileResponse(ROOT / "front" / "admin.html")


@app.get("/api/admin")
async def admin_state(request: Request):
    check(request)
    try:
        import resource  # только Linux/macOS
        memory = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024
    except ImportError:
        memory = None
    return {"uptime": int(time.time() - started), **stats, "memory": memory,
            "uploads_kb": sum(f.stat().st_size for f in UPLOADS.iterdir()) // 1024,
            "track": room["track"], "defaults": defaults, "chat": list(chat_log),
            "players": [{"id": i, "nick": p["data"]["nick"], "online": p["ws"] is not None,
                         "seconds": int(time.time() - p["since"]), "drinks": p["data"]["count"], **p["perms"]}
                        for i, p in players.items()]}


@app.post("/api/admin/perm/{pid}/{key}/{value}")
async def set_perm(pid: str, key: str, value: int, request: Request):
    check(request)
    if pid in players and key in (*defaults, "gravity"):
        apply(players[pid], key, value)
    return {"ok": True}


def apply(p, key, value):
    p["perms"][key] = bool(value)
    send(p, {"t": "perms", "perms": p["perms"]})


@app.post("/api/admin/all/{key}/{value}")
async def set_all(key: str, value: int, request: Request):
    """Общий переключатель: действует на всех сейчас и на новых игроков."""
    check(request)
    if key in defaults:
        defaults[key] = bool(value)
        for p in players.values():
            apply(p, key, value)
    return {"ok": True}


@app.post("/api/admin/kick/{pid}")
async def kick(pid: str, request: Request):
    check(request)
    if pid in players:
        send(players[pid], {"t": "kick"})
        remove(pid)
        stats["kicks"] += 1
    return {"ok": True}


app.mount("/uploads", StaticFiles(directory=UPLOADS), name="uploads")
app.mount("/", StaticFiles(directory=ROOT / "front", html=True), name="front")
