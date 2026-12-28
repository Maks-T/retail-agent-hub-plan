#!/usr/bin/env bash
# Установка и обновление платформы ТЗ и MCP. Запуск от root: bash install.sh
# Рядом должны лежать retail-agent-hub-plan.zip, retail-agent-hub-mcp.zip, retail-agent-hub.zip
# Приложение склада, его сайты в nginx и системный Node скрипт не меняет.
set -Eeuo pipefail

PLAN_HOST=${PLAN_HOST:-plan.sklad-chat.online}
MCP_HOST=${MCP_HOST:-mcp.sklad-chat.online}
HUB_REPO=${HUB_REPO:-git@github.com:Maks-T/retail-agent-hub.git}
APP=/opt/plan-app
MCP=/opt/plan-mcp
NODE_DIR=/opt/plan-node
DATA=/var/lib/plan
HUB=$DATA/hub
ACCESS=/root/plan-access
ACME=/var/www/letsencrypt
NODE_VERSION=v22.24.0
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

say()  { printf '\n\033[1;34m== %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m%s\033[0m\n' "$*"; }
die()  { printf '\033[1;31mОшибка: %s\033[0m\n' "$*" >&2; exit 1; }
trap 'printf "\033[1;31mОстановились на строке %s: %s\033[0m\nИсправьте причину и запустите скрипт снова: сделанное не потеряется.\n" "$LINENO" "$BASH_COMMAND" >&2' ERR
as_plan() { runuser -u plan -- env HOME=$DATA GIT_TERMINAL_PROMPT=0 "$@"; }
hgit() { as_plan git -C "$HUB" -c user.name=plan -c user.email=plan@localhost "$@"; }

[[ $EUID -eq 0 ]] || die 'запустите от root: sudo bash install.sh'
for f in retail-agent-hub-plan.zip retail-agent-hub-mcp.zip; do [[ -f $HERE/$f ]] || die "рядом со скриптом нет $f"; done

say '1/8 Программы'
need=()
for p in unzip:unzip git:git curl:curl ssh-keygen:openssh-client certbot:certbot nginx:nginx; do command -v "${p%%:*}" >/dev/null || need+=("${p##*:}"); done
if ((${#need[@]})); then apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${need[@]}"; fi

if [[ $("$NODE_DIR/bin/node" -v 2>/dev/null || true) != "$NODE_VERSION" ]]; then
  case $(uname -m) in
    x86_64)  arch=x64;   sum=041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463 ;;
    aarch64) arch=arm64; sum=c43161714546e5d65752727747aa2cec49248b03429bc26d406a8c1b097cee85 ;;
    *) die "неизвестный процессор $(uname -m)" ;;
  esac
  tmp=$(mktemp -d)
  curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-$arch.tar.gz" -o "$tmp/node.tgz"
  echo "$sum  $tmp/node.tgz" | sha256sum -c --quiet || die 'архив Node повреждён'
  mkdir "$tmp/node" && tar -xzf "$tmp/node.tgz" -C "$tmp/node" --strip-components=1 --no-same-owner
  rm -rf "$NODE_DIR" && mv "$tmp/node" "$NODE_DIR" && chmod 755 "$NODE_DIR" && rm -rf "$tmp"
fi
echo "Node $("$NODE_DIR/bin/node" -v) в $NODE_DIR"

say '2/8 Пользователь и папки'
id plan &>/dev/null || useradd --system --home-dir $DATA --shell /usr/sbin/nologin plan
install -d -o plan -g plan -m 700 $DATA $DATA/.ssh

say '3/8 Код'
for port in 8790:plan-app 8791:plan-mcp; do
  if ! systemctl is-active -q "${port##*:}" && ss -ltnH "sport = :${port%%:*}" | grep -q .; then die "порт ${port%%:*} занят другой программой"; fi
done
unpack() { # архив, папка
  rm -rf "$2.new" && mkdir -p "$2.new" && unzip -q "$1" -d "$2.new"
  [[ -f $2.new/package.json ]] || die "в $1 нет package.json"
  chown -R root:root "$2.new" && chmod -R u=rwX,go=rX "$2.new"
}
unpack "$HERE/retail-agent-hub-plan.zip" $APP
unpack "$HERE/retail-agent-hub-mcp.zip" $MCP
(cd $MCP.new && PATH=$NODE_DIR/bin:$PATH npm ci --omit=dev --ignore-scripts --no-fund --no-audit --loglevel=error)
chmod -R go=rX $MCP.new

env_file() { [[ -f $1 ]] || install -o plan -g plan -m 600 "$2" "$1"; }
sed "s#^PUBLIC_URL=.*#PUBLIC_URL=https://$PLAN_HOST#; s#^MCP_URL=.*#MCP_URL=https://$MCP_HOST/mcp#; s#^GIT_PUSH=.*#GIT_PUSH=0#" $APP.new/.env.example > /tmp/plan-app.env.$$
env_file $DATA/app.env /tmp/plan-app.env.$$; rm -f /tmp/plan-app.env.$$
env_file $DATA/mcp.env $MCP.new/.env.example
env_file $DATA/users.json $APP.new/config/users.example.json

say '4/8 Хранилище'
[[ -f $DATA/.ssh/id_ed25519 ]] || as_plan ssh-keygen -q -t ed25519 -N '' -C plan -f $DATA/.ssh/id_ed25519
grep -qs '^github.com ssh-ed25519' $DATA/.ssh/known_hosts || echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' | as_plan tee -a $DATA/.ssh/known_hosts >/dev/null

github=0
refs=
if grep -q '^GIT_PUSH=1' $DATA/app.env; then github=1
else
  while ! refs=$(as_plan git ls-remote "$HUB_REPO" 2>/dev/null); do
    web=${HUB_REPO#git@github.com:}; web=${web%.git}
    echo "Дайте серверу доступ к хранилищу: https://github.com/$web/settings/keys/new"
    echo 'Title: plan, отметьте Allow write access, в поле Key вставьте строку:'
    echo; cat $DATA/.ssh/id_ed25519.pub; echo
    read -rp 'Добавили: Enter. Пока без GitHub: введите нет и Enter. ' a </dev/tty || a=нет
    [[ $a == нет ]] && break
  done
  if refs=$(as_plan git ls-remote "$HUB_REPO" 2>/dev/null); then
    github=1
    if [[ $HUB_REPO == git@github.com:* ]]; then
      web=${HUB_REPO#git@github.com:}; web=${web%.git}
      if [[ $(curl -s -o /dev/null -w '%{http_code}' "https://github.com/$web") == 200 ]]; then
        warn "Хранилище публичное: все ТЗ, снимки и ведомости увидит любой. Сделайте его приватным: https://github.com/$web/settings"
        read -rp 'Сделали: Enter. Всё равно отправлять в публичное: введите да. Пока без GitHub: нет. ' a </dev/tty || a=нет
        if [[ $a == нет ]] || { [[ $a != да ]] && [[ $(curl -s -o /dev/null -w '%{http_code}' "https://github.com/$web") == 200 ]]; }; then github=0; warn 'Продолжаем без GitHub, данные хранятся на сервере.'; fi
      fi
    fi
  fi
fi

if [[ ! -d $HUB/.git ]]; then
  [[ ! -e $HUB ]] || die "$HUB уже есть, но это не хранилище. Проверьте папку и уберите её"
  if ((github)) && [[ -n $refs ]]; then
    as_plan git clone -q "$HUB_REPO" $HUB
    if [[ ! -d $HUB/screens ]]; then rm -rf $HUB; die "в $HUB_REPO нет папки screens: содержимое retail-agent-hub.zip должно лежать в корне. Исправьте или очистите репозиторий и запустите снова"; fi
  else
    [[ -f $HERE/retail-agent-hub.zip ]] || die 'рядом со скриптом нет retail-agent-hub.zip с первой картой'
    install -d -o plan -g plan -m 700 $HUB
    unzip -q "$HERE/retail-agent-hub.zip" -d $HUB && chown -R plan:plan $HUB
    hgit init -q -b main; hgit add -A; hgit commit -q -m 'Первая карта экранов'
  fi
fi
if ((github)) && ! grep -q '^GIT_PUSH=1' $DATA/app.env; then
  hgit remote get-url origin &>/dev/null || hgit remote add origin "$HUB_REPO"
  if [[ -z $refs ]]; then hgit push -q -u origin HEAD
  elif ! hgit fetch -q origin || ! hgit merge-base HEAD "origin/$(hgit rev-parse --abbrev-ref HEAD)" &>/dev/null; then die "в GitHub уже лежат другие данные, чем на сервере. Оставьте $HUB_REPO пустым и запустите снова"; fi
  sed -i 's/^GIT_PUSH=.*/GIT_PUSH=1/' $DATA/app.env
fi
((github)) && echo "GitHub: $HUB_REPO" || echo 'GitHub выключен. Чтобы включить, запустите скрипт ещё раз'

say '5/8 Службы'
if [[ -f $DATA/plan.db ]]; then
  systemctl stop plan-app
  install -d -o plan -g plan -m 700 $DATA/backup
  as_plan "$NODE_DIR/bin/node" --no-warnings -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('$DATA/plan.db').exec(\"VACUUM INTO '$DATA/backup/plan-$(date +%Y%m%d-%H%M%S).db'\")"
  find $DATA/backup -name 'plan-*.db' -printf '%T@ %p\n' | sort -rn | tail -n +11 | cut -d' ' -f2- | xargs -r rm -f
fi
for d in $APP $MCP; do rm -rf $d.old; [[ ! -d $d ]] || mv $d $d.old; mv $d.new $d; done
units() {
  for s in plan-app plan-mcp; do
    sed "s#^ExecStart=.*#ExecStart=$NODE_DIR/bin/node src/index.ts#; s#^ProtectHome=.*#ProtectHome=true\nInaccessiblePaths=-/var/www#" /opt/$s/deploy/$s.service > /etc/systemd/system/$s.service
  done
  systemctl daemon-reload; systemctl enable -q plan-app plan-mcp; systemctl restart plan-app plan-mcp
}
healthy() { local _; for _ in $(seq 30); do curl -fs -m 2 http://127.0.0.1:8790/health >/dev/null && curl -fs -m 2 http://127.0.0.1:8791/health >/dev/null && return 0; sleep 1; done; return 1; }
units
if ! healthy; then
  journalctl -u plan-app -u plan-mcp -n 30 --no-pager || true
  if [[ -d $APP.old && -d $MCP.old ]]; then
    warn 'Новая версия не запустилась, возвращаю прежнюю.'
    for d in $APP $MCP; do rm -rf $d.bad; mv $d $d.bad; mv $d.old $d; done
    units; healthy && warn 'Прежняя версия работает.'
  fi
  die 'службы не запустились, журнал выше'
fi
echo 'plan-app и plan-mcp работают'

cat > /usr/local/bin/plan <<W
#!/bin/sh
# Команды платформы ТЗ: plan password vitaly, plan token add agent-vitaly, plan guide vitaly
cd $APP && exec runuser -u plan -- env HOME=$DATA PLAN_ENV=$DATA/app.env $NODE_DIR/bin/node --no-warnings src/cli.ts "\$@"
W
chmod 755 /usr/local/bin/plan

say '6/8 Сертификат и nginx'
site=/etc/nginx/sites-available/$PLAN_HOST
link=/etc/nginx/sites-enabled/$PLAN_HOST
cert=/etc/letsencrypt/live/$PLAN_HOST
mkdir -p $ACME
apply() { # проверяем до перезагрузки: ошибка не должна задеть остальные сайты
  ln -sfn "$site" "$link"
  if ! nginx -t 2>/tmp/plan-nginx.$$; then
    cat /tmp/plan-nginx.$$ >&2; rm -f /tmp/plan-nginx.$$
    if [[ -f $site.bak ]]; then mv "$site.bak" "$site"; else rm -f "$site" "$link"; fi
    die 'nginx не принял настройки, они отменены, остальные сайты работают как раньше'
  fi
  rm -f /tmp/plan-nginx.$$; systemctl reload nginx
}
http_block() {
  cat <<N
server {
    listen 80;
    listen [::]:80;
    server_name $PLAN_HOST $MCP_HOST;

    location ^~ /.well-known/acme-challenge/ {
        root $ACME;
        default_type "text/plain";
    }
    location / {
        return 301 https://\$host\$request_uri;
    }
}
N
}
https_block() { # домен, размер запроса
  cat <<N

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name $1;

    ssl_certificate $cert/fullchain.pem;
    ssl_certificate_key $cert/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    client_max_body_size $2;
    proxy_http_version 1.1;
    proxy_set_header Host \$host;
    proxy_set_header X-Real-IP \$remote_addr;
    proxy_set_header Connection "";
N
}
[[ ! -f $site ]] || cp -a "$site" "$site.bak"
if [[ ! -f $cert/fullchain.pem ]]; then
  for d in "$PLAN_HOST" "$MCP_HOST"; do getent ahosts "$d" >/dev/null || die "домен $d не найден. Добавьте A-запись на адрес сервера, подождите несколько минут и запустите снова"; done
  http_block > "$site"; apply
  # nginx подхватывает настройки не мгновенно: ждём, пока проверочный файл откроется по обоим доменам
  mkdir -p $ACME/.well-known/acme-challenge; probe=plan-$RANDOM$RANDOM; echo "$probe" > $ACME/.well-known/acme-challenge/$probe
  for d in "$PLAN_HOST" "$MCP_HOST"; do
    got=
    for _ in $(seq 10); do got=$(curl -s -m 5 "http://$d/.well-known/acme-challenge/$probe" || true); [[ $got == "$probe" ]] && break; sleep 1; done
    if [[ $got != "$probe" ]]; then rm -f $ACME/.well-known/acme-challenge/$probe; die "домен $d открывает не этот сервер. Проверьте A-запись (и AAAA, если она есть) и порт 80, затем запустите снова"; fi
  done
  rm -f $ACME/.well-known/acme-challenge/$probe
  certbot certonly --webroot -w $ACME -d "$PLAN_HOST" -d "$MCP_HOST" --cert-name "$PLAN_HOST" --non-interactive --agree-tos --keep-until-expiring --deploy-hook 'systemctl reload nginx' ${CERTBOT_EMAIL:+-m "$CERTBOT_EMAIL"} \
    || die 'сертификат не выдан. Проверьте, что оба домена указывают на этот сервер. Если certbot просит почту: CERTBOT_EMAIL=ваша@почта bash install.sh'
fi
{
  http_block
  https_block "$PLAN_HOST" 51m
  cat <<'N'

    gzip on;
    gzip_proxied any;
    gzip_types text/css text/javascript application/json image/svg+xml;

    location / {
        proxy_pass http://127.0.0.1:8790;
        proxy_request_buffering off;
        proxy_read_timeout 300s;
    }

    # живые обновления: без буфера, соединение держится долго
    location = /api/live {
        proxy_pass http://127.0.0.1:8790;
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
N
  https_block "$MCP_HOST" 5m
  cat <<'N'

    location / {
        proxy_pass http://127.0.0.1:8791;
        proxy_read_timeout 60s;
    }
}
N
} > "$site"
apply; rm -f "$site.bak"

say '7/8 Пароли и токены'
if [[ -f $DATA/.access-issued ]]; then echo "Уже выданы раньше, не меняю. Новый пароль: plan password vitaly, новый токен: plan token add agent-vitaly"
else
  rm -rf $ACCESS.new; install -d -m 700 $ACCESS.new
  for u in vitaly andrey maxim; do (umask 077; plan password $u > $ACCESS.new/$u.md); done
  for u in agent-vitaly agent-andrey agent-maxim; do (umask 077; plan token add $u > $ACCESS.new/$u.md); done
  rm -rf $ACCESS; mv $ACCESS.new $ACCESS; as_plan touch $DATA/.access-issued
  echo "Готовые сообщения с инструкциями: $ACCESS"; ls $ACCESS
fi

say '8/8 Проверка снаружи'
ok=1
for u in "https://$PLAN_HOST/health" "https://$MCP_HOST/health"; do
  if curl -fs -m 10 --retry 5 --retry-delay 1 --retry-all-errors "$u" >/dev/null; then echo "Работает: $u"; else warn "Не отвечает: $u"; ok=0; fi
done
((ok)) || die 'службы работают, но по домену не открываются. Проверьте DNS и порт 443'
printf '\n\033[1;32mГотово: https://%s\033[0m\nMCP: https://%s/mcp\n' "$PLAN_HOST" "$MCP_HOST"
[[ ! -d $ACCESS ]] || echo "Отправьте файлы из $ACCESS участникам лично, затем удалите папку: rm -r $ACCESS"
