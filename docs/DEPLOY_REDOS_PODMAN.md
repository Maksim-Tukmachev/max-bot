# Развёртывание MAX Helpdesk на РЕД ОС с Podman

Инструкция рассчитана на РЕД ОС 7.3/8, сервер с `systemd`, доступом к интернету по HTTPS и правами `sudo`. Используется rootful Podman: контейнеры запускаются системными службами и не зависят от пользовательской сессии.

## 1. Что получится

```text
systemd
  ├─ max-helpdesk-v2-db.service
  │    └─ Podman: PostgreSQL 16 + постоянный volume
  └─ max-helpdesk-v2-app.service
       └─ Podman: бот + миграции + seed + polling MAX
```

- сервисы автоматически стартуют после перезагрузки;
- при падении контейнер перезапускается;
- при временном отказе MAX polling переподключается внутри приложения;
- база хранится в named volume `max-helpdesk-v2-pgdata` и не удаляется при обновлении;
- наружу не публикуется ни PostgreSQL, ни приложение; health доступен только на `127.0.0.1:3100`;
- для polling домен, Nginx и входящие порты не нужны.
- оба V2-контейнера используют host network без Podman bridge и пробросов: V2-PostgreSQL слушает только `127.0.0.1:5433`, приложение — только `127.0.0.1:3100`. Старая БД на стандартном `5432` не затрагивается.

Развёртывание полностью изолировано от прежней версии: используются отдельные каталог, контейнеры, образ, сеть, службы, volume и health-порт. Скрипты не останавливают, не перезапускают и не изменяют старый экземпляр в `/opt/max-helpdesk`.

> Два процесса не должны одновременно использовать один `MAX_BOT_TOKEN` в режиме polling. Для параллельной проверки используйте отдельный токен. Если токен остаётся прежним, старый бот нужно остановить вручную — установщик намеренно этого не делает.

## 2. Установка пакетов

```bash
sudo dnf install -y podman git rsync openssl curl

podman --version
sudo podman info
```

Если сервер использует прокси, настройте его для Podman до скачивания образов.

## 3. Получение проекта

```bash
sudo mkdir -p /srv
cd /srv
sudo git clone --branch codex/hospital-ticket-architecture \
  https://github.com/Maksim-Tukmachev/max-bot.git max-helpdesk-v2-src
sudo chown -R "$USER":"$USER" /srv/max-helpdesk-v2-src
cd /srv/max-helpdesk-v2-src
```

## 4. Настройка `.env`

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Сгенерируйте пароль без символов, требующих URL-кодирования:

```bash
openssl rand -hex 24
```

Минимальная конфигурация:

```dotenv
NODE_ENV=production
HTTP_HOST=0.0.0.0
PORT=3000
LOG_LEVEL=info
LOG_RETENTION_DAYS=30

POSTGRES_DB=max_helpdesk
POSTGRES_USER=helpdesk
POSTGRES_PASSWORD=ВСТАВЬТЕ_СГЕНЕРИРОВАННЫЙ_ПАРОЛЬ
DATABASE_URL=postgresql://helpdesk:ТОТ_ЖЕ_ПАРОЛЬ@db:5432/max_helpdesk?schema=public

MAX_BOT_TOKEN=ТОКЕН_БОТА_MAX
MAX_MODE=polling
MAX_WEBHOOK_DOMAIN=
MAX_WEBHOOK_SECRET=

REPORT_TIMEZONE=Europe/Samara
SUPERADMIN_MAX_USER_ID=ВАШ_ЧИСЛОВОЙ_MAX_ID
```

`POSTGRES_PASSWORD` и пароль внутри `DATABASE_URL` должны совпадать. Токен и `.env` нельзя коммитить в Git.

## 5. Установка и первый запуск

```bash
cd /srv/max-helpdesk-v2-src
sudo ./deploy/podman/install.sh
```

Скрипт:

1. копирует приложение в `/opt/max-helpdesk-v2`;
2. создаёт volume `max-helpdesk-v2-pgdata`;
3. скачивает PostgreSQL и Node.js;
4. собирает локальный образ приложения через сеть хоста, чтобы использовать DNS и proxy-настройки сервера;
5. устанавливает и включает systemd-службы;
6. проверяет, что V2-порты `5433` и `3100` не заняты ручными процессами;
7. запускает PostgreSQL и бота;
8. ждёт успешный health-check и при ошибке выводит последние записи журнала.

## 6. Проверка

```bash
sudo systemctl status max-helpdesk-v2-db.service --no-pager
sudo systemctl status max-helpdesk-v2-app.service --no-pager

curl --fail http://127.0.0.1:3100/health
# ожидается: {"status":"ok"}

sudo journalctl -u max-helpdesk-v2-app.service -n 100 --no-pager
sudo podman ps
```

После этого отправьте боту `/start`. В логах должна появиться запись `update.processed` с `outcome: ok`.

## 7. Повседневное управление

```bash
# логи бота в реальном времени
sudo journalctl -u max-helpdesk-v2-app.service -f

# перезапуск только бота
sudo systemctl restart max-helpdesk-v2-app.service

# перезапуск всего комплекса
sudo systemctl restart max-helpdesk-v2-db.service
sudo systemctl restart max-helpdesk-v2-app.service

# остановка
sudo systemctl stop max-helpdesk-v2-app.service max-helpdesk-v2-db.service

# запуск
sudo systemctl start max-helpdesk-v2-db.service max-helpdesk-v2-app.service
```

## 8. Обновление

```bash
cd /srv/max-helpdesk-v2-src
git fetch origin
git switch codex/hospital-ticket-architecture
git pull --ff-only origin codex/hospital-ticket-architecture
sudo ./deploy/podman/install.sh
```

База не пересоздаётся. Перед запуском новой версии entrypoint автоматически выполняет `prisma migrate deploy` и безопасный seed через upsert.

## 9. Резервное копирование

```bash
cd /opt/max-helpdesk-v2
sudo ./scripts/podman-backup.sh
```

Файл появится в `/opt/max-helpdesk-v2/backups/`.

Восстановление выполняйте только при остановленном боте:

```bash
sudo systemctl stop max-helpdesk-v2-app.service
gzip -dc /opt/max-helpdesk-v2/backups/max_helpdesk_v2_YYYYMMDD_HHMMSS.sql.gz | \
  sudo podman exec -i max-helpdesk-v2-db sh -lc \
  'psql -h 127.0.0.1 -p 5433 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
sudo systemctl start max-helpdesk-v2-app.service
```

## 10. Диагностика

### Бот не отвечает

```bash
sudo systemctl status max-helpdesk-v2-app.service --no-pager
sudo journalctl -u max-helpdesk-v2-app.service -n 200 --no-pager
curl --fail http://127.0.0.1:3100/health
curl -Iv --connect-timeout 10 https://platform-api2.max.ru
```

Проверьте исходящий TCP/443, DNS, системное время и корректность `MAX_BOT_TOKEN`.

### Сборка падает на `npm ci` с `Exit handler never called`

Это сообщение npm обычно скрывает сетевой таймаут при обращении к registry. В актуальном Dockerfile `npm ci` автоматически повторяется до четырёх раз, а Podman build использует сеть хоста. Обновите ветку и повторно запустите установщик — операция идемпотентна:

```bash
cd /srv/max-helpdesk-v2-src
git pull --ff-only origin codex/hospital-ticket-architecture
sudo ./deploy/podman/install.sh
```

Если все попытки завершились ошибкой, проверьте registry с самого сервера:

```bash
curl -Iv --connect-timeout 15 https://registry.npmjs.org/
```

### База недоступна

```bash
sudo systemctl status max-helpdesk-v2-db.service --no-pager
sudo podman logs max-helpdesk-v2-db
sudo podman volume inspect max-helpdesk-v2-pgdata
```

### После изменения `.env`

```bash
cd /srv/max-helpdesk-v2-src
sudo ./deploy/podman/install.sh
```

Одного редактирования файла недостаточно: уже запущенный процесс не перечитывает переменные окружения.

## 11. Удаление приложения

```bash
cd /srv/max-helpdesk-v2-src
sudo ./deploy/podman/uninstall.sh
```

Скрипт удаляет только V2-службы и V2-контейнеры, сохраняя V2-volume базы. Старая версия не затрагивается. Для безвозвратного удаления данных V2 требуется отдельная явная команда:

```bash
sudo podman volume rm max-helpdesk-v2-pgdata
```
