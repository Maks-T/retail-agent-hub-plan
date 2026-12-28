# Установка на сервер

Приложение и MCP работают двумя службами рядом с приложением склада и его файлов не касаются. Порты 8790 и 8791 открыты только внутри сервера.

## 1. Подготовка

В DNS добавьте записи `plan` и `mcp` на адрес сервера. Проверьте Node и git:

```bash
/usr/bin/node -v && git --version
```

Нужен Node 22.18 или новее. Если Node другой версии использует приложение склада, не обновляйте его: поставьте второй рядом и исправьте путь в `ExecStart` обеих служб.

```bash
sudo useradd --system --home-dir /var/lib/plan --create-home --shell /usr/sbin/nologin plan
```

## 2. Доступ к хранилищу

```bash
sudo -u plan mkdir -p -m 700 /var/lib/plan/.ssh && sudo -u plan ssh-keygen -t ed25519 -N "" -C plan -f /var/lib/plan/.ssh/id_ed25519 && sudo cat /var/lib/plan/.ssh/id_ed25519.pub
```

Добавьте показанный ключ в GitHub: `retail-agent-hub` → Settings → Deploy keys → Add deploy key, отметьте **Allow write access**.

```bash
sudo -u plan sh -c 'ssh-keyscan github.com >> /var/lib/plan/.ssh/known_hosts' && sudo ssh-keygen -lf /var/lib/plan/.ssh/known_hosts
```

Сверьте отпечатки с опубликованными на странице GitHub «GitHub's SSH key fingerprints».

Первая карта уже должна лежать в `retail-agent-hub` (содержимое архива `retail-agent-hub.zip` в корне).

```bash
sudo -u plan git clone git@github.com:Maks-T/retail-agent-hub.git /var/lib/plan/hub
```

## 3. Код

Распакуйте архивы или склонируйте репозитории в `/opt/plan-app` и `/opt/plan-mcp`. Владелец root, пользователь `plan` только читает.

```bash
cd /opt/plan-mcp && sudo npm ci --omit=dev
```

```bash
sudo install -o plan -g plan -m 600 /opt/plan-app/.env.example /var/lib/plan/app.env
```

```bash
sudo install -o plan -g plan -m 600 /opt/plan-mcp/.env.example /var/lib/plan/mcp.env
```

```bash
sudo install -o plan -g plan -m 600 /opt/plan-app/config/users.example.json /var/lib/plan/users.json
```

## 4. Запуск

```bash
sudo cp /opt/plan-app/deploy/plan-app.service /opt/plan-mcp/deploy/plan-mcp.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now plan-app plan-mcp
```

```bash
sudo journalctl -u plan-app -u plan-mcp -n 20 --no-pager
```

В журнале должно быть «Восстановлено из хранилища: экранов 136».

## 5. Домены

```bash
sudo cp /opt/plan-app/deploy/nginx-plan.conf /opt/plan-mcp/deploy/nginx-mcp.conf /etc/nginx/conf.d/ && sudo nginx -t && sudo systemctl reload nginx
```

```bash
sudo certbot --nginx -d plan.sklad-chat.online -d mcp.sklad-chat.online
```

Вход работает только по https.

## 6. Пароли и токены

```bash
cd /opt/plan-app && for u in vitaly andrey maxim; do sudo -u plan PLAN_ENV=/var/lib/plan/app.env node --no-warnings src/cli.ts password $u; done
```

```bash
cd /opt/plan-app && for a in agent-vitaly agent-andrey agent-maxim; do sudo -u plan PLAN_ENV=/var/lib/plan/app.env node --no-warnings src/cli.ts token add $a; done
```

Каждая команда печатает готовое сообщение: инструкцию, адрес и пароль либо команды подключения с токеном. Перешлите его участнику лично. Повторить инструкцию без пароля можно командой `guide vitaly`.

## Обновление

Замените код в `/opt/plan-app` и `/opt/plan-mcp`, для MCP повторите `npm ci --omit=dev`, затем:

```bash
sudo systemctl restart plan-app plan-mcp
```

## Восстановление

На новом сервере повторите установку: база соберётся из `retail-agent-hub`. Пароли и токены в хранилище не попадают, их нужно выдать заново.
