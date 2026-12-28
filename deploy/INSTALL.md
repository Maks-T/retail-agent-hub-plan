# Установка на сервер

1. В DNS добавьте A-записи `plan` и `mcp` на адрес сервера.
2. Загрузите в одну папку на сервере `install.sh`, `retail-agent-hub-plan.zip`, `retail-agent-hub-mcp.zip`, `retail-agent-hub.zip`.
3. Запустите от root:

```bash
bash install.sh
```

Скрипт остановится один раз и покажет ключ: добавьте его в GitHub, `retail-agent-hub` → Settings → Deploy keys, с отметкой Allow write access. Хранилище должно быть приватным. Пустое хранилище скрипт заполнит сам.

## Где что лежит

| Путь | Что там |
|---|---|
| `/opt/plan-app`, `/opt/plan-mcp` | код |
| `/opt/plan-node` | отдельный Node, системный не меняется |
| `/var/lib/plan` | база, данные, настройки, копии базы перед обновлениями |
| `/root/plan-access` | сообщения с паролями и токенами. Отправьте участникам и удалите |
| `/etc/nginx/sites-available/plan.sklad-chat.online` | настройки обоих доменов |

## Обновление

Положите новые архивы рядом с `install.sh` и запустите его снова. Данные, пароли и токены сохранятся. Если новая версия не запустится, вернётся прежняя.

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
journalctl -u plan-app -u plan-mcp -n 50 --no-pager
```

## Восстановление

На новом сервере запустите `install.sh`: база соберётся из `retail-agent-hub`. Пароли и токены будут новые.
