# Виртуальный клуб

    club/
      front/    index.html, style.css, game.js
      server/   main.py
      uploads/  аватары (удаляются при выходе игрока)
      requirements.txt

## Запуск (Python 3.11)
    python -m venv .venv
    source .venv/bin/activate        # Windows: .venv\Scripts\activate
    pip install -r requirements.txt
    cd server
    uvicorn main:app --reload

Откройте http://localhost:8000. Phaser загружается с CDN, нужен интернет.

## Проверка с телефона
1. Телефон и компьютер в одной Wi-Fi-сети.
2. Запустите так, чтобы сервер был виден в сети: `uvicorn main:app --reload --host 0.0.0.0`
3. Узнайте IP компьютера: `ipconfig` (Windows), `ipconfig getifaddr en0` (macOS), `hostname -I` (Linux).
4. Откройте на телефоне `http://<IP>:8000`. Если не открывается, разрешите Python в брандмауэре. Гостевые сети часто запрещают связь между устройствами.

## Деплой на Render (ссылка для друзей)
1. Залейте папку в GitHub и создайте на render.com Web Service (Render и GitHub требуют аккаунт).
2. Build: `pip install -r requirements.txt`
3. Start: `uvicorn main:app --app-dir server --host 0.0.0.0 --port $PORT`
4. Переменная окружения: `PYTHON_VERSION=3.11.9`

Render выдаёт HTTPS, клиент сам переключается на WSS. На HTTPS-странице обычный ws:// браузер заблокирует.
Бесплатный сервис засыпает без посетителей: откройте ссылку за пару минут до вечеринки.
Запускайте один процесс (без --workers): состояние хранится в памяти.

## Управление
ПК: стрелки или A/D, пробел (или W) прыжок, E взять/пить, 1–3 напиток, Enter чат.
Телефон: кнопки или свайп с удержанием; долгое нажатие на напиток открывает выбор.
На iPhone без звука проверьте переключатель беззвучного режима.

## Что улучшить потом
- 2–3 комнаты: сделать `players` и `history` словарями по id комнаты, путь `/ws/{room}`
- эмодзи-реакции
- поддержка геймпада
- пароль на вход, чтобы не заходили посторонние
- автопереподключение после обрыва
