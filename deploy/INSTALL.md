# Установка на сервер

1. В DNS добавьте A-записи `plan` и `mcp` на адрес сервера.
2. На сервере от root:

```bash
git clone git@github.com:Maks-T/retail-agent-hub-plan.git /root/plan-setup
```

```bash
bash /root/plan-setup/deploy/install.sh
```

Доступ к GitHub идёт по одному ключу: `/root/.ssh/id_ed25519_work_github`. Скрипт копирует его в `/var/lib/plan/.ssh`, чтобы служба могла отправлять данные. Другой ключ: `SSH_KEY=/путь/к/ключу bash install.sh`.

`retail-agent-hub` должен быть приватным: в нём все ТЗ, снимки и ведомости.

## Где что лежит

| Путь | Что там |
|---|---|
| `/opt/plan-app`, `/opt/plan-mcp` | код |
| `/opt/plan-node` | отдельный Node, системный не меняется |
| `/var/lib/plan` | база, данные, настройки, копии базы перед обновлениями |
| `/root/plan-access` | сообщения с паролями и токенами. Отправьте участникам и удалите |
| `/etc/nginx/sites-available/plan.sklad-chat.online` | настройки обоих доменов |

## Обновление

Отправьте новый код в GitHub, в ветку `main`, затем на сервере:

```bash
plan update
```

Данные, пароли и токены сохранятся, перед обновлением делается копия базы. Если новая версия не запустится, вернётся прежняя.

## Загрузить данные через хаб

Файлы хаба пишет сама платформа, поэтому правки в них она вернёт обратно. Чтобы занести данные, положите их в папку `inbox` репозитория хаба: таблицы `inbox/tables/<id>.tsv`, страницу UI kit `inbox/ui-kit.html`. Затем на сервере:

```bash
plan load
```

Файл, который уже загружали, пропускается: более поздние правки на платформе не затираются.

## Команды

```bash
plan password vitaly
```

```bash
plan token add agent-vitaly
```

```bash
plan token revoke agent-vitaly
```

```bash
journalctl -u plan-app -u plan-mcp -u plan-build -n 50 --no-pager
```

## Восстановление

На новом сервере запустите `install.sh`: база соберётся из `retail-agent-hub`. Пароли и токены будут новые.
