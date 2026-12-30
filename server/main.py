"""Сервер клуба: только ретранслирует состояние, физику считает клиент."""
import asyncio, base64, binascii, json, math, time, uuid
from collections import deque
from pathlib import Path

from fastapi import FastAPI, WebSocket
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent.parent
UPLOADS = ROOT / "uploads"
UPLOADS.mkdir(exist_ok=True)

MAX_PLAYERS = 20
TIMEOUT = 5            # секунд тишины до удаления игрока
BAR = (1350, 1650)     # зона бара (как в game.js)

app = FastAPI()
players = {}           # id -> {"data": публичные данные, "q": очередь отправки, ...}
history = deque(maxlen=20)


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
                 f=m.get("f") is True, a=m.get("a") is True)
        broadcast({"t": "state", "id": pid, **{k: d[k] for k in "xyfa"}}, skip=pid)
    elif t == "chat" and isinstance(m.get("text"), str):
        text = m["text"].strip()[:100]
        if not text or now - p["chat_at"] < 2:
            return
        p["chat_at"] = now
        item = {"t": "chat", "id": pid, "nick": d["nick"], "text": text}
        history.append(item)
        broadcast(item)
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


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()
    pid, task = uuid.uuid4().hex[:8], None
    try:
        m = await recv(ws, 15)
        nick = m.get("nick")
        nick = " ".join(nick.split())[:14] if isinstance(nick, str) else ""
        taken = {p["data"]["nick"].lower() for p in players.values()}
        error = None
        if m.get("t") != "join" or not nick:
            error = "Введите ник"
        elif nick.lower() in taken:
            n = 2
            while f"{nick}{n}".lower() in taken:
                n += 1
            error = f"Ник занят. Попробуйте «{nick}{n}»"
        elif len(players) >= MAX_PLAYERS:
            error = "Клуб полон"
        if error:
            await ws.send_json({"t": "err", "msg": error})
            await ws.close()
            return
        char = m.get("char") if type(m.get("char")) is int and 0 <= m["char"] <= 3 else 0
        data = {"id": pid, "nick": nick, "char": char, "img": save_png(m.get("png"), pid),
                "x": 1000, "y": 700, "f": False, "a": False, "drink": None, "count": 0}
        q = asyncio.Queue()
        players[pid] = {"data": data, "q": q, "chat_at": 0, "take_at": -10}
        task = asyncio.create_task(writer(ws, q))
        send(players[pid], {"t": "welcome", "id": pid, "history": list(history),
                            "players": [p["data"] for p in players.values()]})
        broadcast({"t": "join", "p": data}, skip=pid)
        while True:
            try:
                handle(pid, await recv(ws, TIMEOUT))
            except ValueError:
                pass  # кривое сообщение просто игнорируем
    except Exception:
        pass  # обрыв или таймаут
    finally:
        if task:
            task.cancel()
        gone = players.pop(pid, None)
        if gone:
            broadcast({"t": "leave", "id": pid, "nick": gone["data"]["nick"]})
            (UPLOADS / f"{pid}.png").unlink(missing_ok=True)
        try:
            await ws.close()
        except Exception:
            pass


app.mount("/uploads", StaticFiles(directory=UPLOADS), name="uploads")
app.mount("/", StaticFiles(directory=ROOT / "front", html=True), name="front")
