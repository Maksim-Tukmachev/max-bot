# Развёртывание MAX Helpdesk на РЕД ОС с Podman

Инструкция рассчитана на РЕД ОС 7.3/8, сервер с `systemd`, доступом к интернету по HTTPS и правами `sudo`. Используется rootful Podman: контейнеры запускаются системными службами и не зависят от пользовательской сессии.

## 1. Что получится

```text
systemd
  ├─ max-helpdesk-db.service
  │    └─ Podman: PostgreSQL 16 + постоянный volume
  └─ max-helpdesk-app.service
       └─ Podman: бот + миграции + seed + polling MAX
```

- сервисы автоматически стартуют после перезагрузки;
- при падении контейнер перезапускается;
- при временном отказе MAX polling переподключается внутри приложения;
- база хранится в named volume `max-helpdesk-pgdata` и не удаляется при обновлении;
- наружу не публикуется ни PostgreSQL, ни приложение; health доступен только на `127.0.0.1:3000`;
- для polling домен, Nginx и входящие порты не нужны.

## 2. Установка пакетов

```bash
sudo dnf update -y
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
  https://github.com/Maksim-Tukmachev/max-bot.git max-helpdesk-src
sudo chown -R "$USER":"$USER" /srv/max-helpdesk-src
cd /srv/max-helpdesk-src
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
cd /srv/max-helpdesk-src
sudo ./deploy/podman/install.sh
```

Скрипт:

1. копирует приложение в `/opt/max-helpdesk`;
2. создаёт сеть `max-helpdesk-net`;
3. создаёт volume `max-helpdesk-pgdata`;
4. скачивает PostgreSQL и Node.js;
5. собирает локальный образ приложения;
6. устанавливает и включает systemd-службы;
7. запускает PostgreSQL и бота.

## 6. Проверка

```bash
sudo systemctl status max-helpdesk-db.service --no-pager
sudo systemctl status max-helpdesk-app.service --no-pager

curl --fail http://127.0.0.1:3000/health
# ожидается: {"status":"ok"}

sudo journalctl -u max-helpdesk-app.service -n 100 --no-pager
sudo podman ps
```

После этого отправьте боту `/start`. В логах должна появиться запись `update.processed` с `outcome: ok`.

## 7. Повседневное управление

```bash
# логи бота в реальном времени
sudo journalctl -u max-helpdesk-app.service -f

# перезапуск только бота
sudo systemctl restart max-helpdesk-app.service

# перезапуск всего комплекса
sudo systemctl restart max-helpdesk-db.service
sudo systemctl restart max-helpdesk-app.service

# остановка
sudo systemctl stop max-helpdesk-app.service max-helpdesk-db.service

# запуск
sudo systemctl start max-helpdesk-db.service max-helpdesk-app.service
```

## 8. Обновление

```bash
cd /srv/max-helpdesk-src
git fetch origin
git switch codex/hospital-ticket-architecture
git pull --ff-only origin codex/hospital-ticket-architecture
sudo ./deploy/podman/install.sh
```

База не пересоздаётся. Перед запуском новой версии entrypoint автоматически выполняет `prisma migrate deploy` и безопасный seed через upsert.

## 9. Резервное копирование

```bash
cd /opt/max-helpdesk
sudo ./scripts/podman-backup.sh
```

Файл появится в `/opt/max-helpdesk/backups/`.

Восстановление выполняйте только при остановленном боте:

```bash
sudo systemctl stop max-helpdesk-app.service
gzip -dc /opt/max-helpdesk/backups/max_helpdesk_YYYYMMDD_HHMMSS.sql.gz | \
  sudo podman exec -i max-helpdesk-db sh -lc \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
sudo systemctl start max-helpdesk-app.service
```

## 10. Диагностика

### Бот не отвечает

```bash
sudo systemctl status max-helpdesk-app.service --no-pager
sudo journalctl -u max-helpdesk-app.service -n 200 --no-pager
curl --fail http://127.0.0.1:3000/health
curl -Iv --connect-timeout 10 https://platform-api2.max.ru
```

Проверьте исходящий TCP/443, DNS, системное время и корректность `MAX_BOT_TOKEN`.

### База недоступна

```bash
sudo systemctl status max-helpdesk-db.service --no-pager
sudo podman logs max-helpdesk-db
sudo podman volume inspect max-helpdesk-pgdata
```

### После изменения `.env`

```bash
cd /srv/max-helpdesk-src
sudo ./deploy/podman/install.sh
```

Одного редактирования файла недостаточно: уже запущенный процесс не перечитывает переменные окружения.

## 11. Удаление приложения

```bash
cd /srv/max-helpdesk-src
sudo ./deploy/podman/uninstall.sh
```

Скрипт сохраняет volume базы. Для безвозвратного удаления данных требуется отдельная явная команда:

```bash
sudo podman volume rm max-helpdesk-pgdata
```
