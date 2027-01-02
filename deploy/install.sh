#!/usr/bin/env bash
# Установка и обновление платформы ТЗ и MCP. Запуск от root: bash install.sh
# Код и данные берутся из GitHub по SSH. Обновление после установки: plan update
# Приложение склада, его сайты в nginx и системный Node скрипт не меняет.
set -Eeuo pipefail

PLAN_HOST=${PLAN_HOST:-plan.sklad-chat.online}
MCP_HOST=${MCP_HOST:-mcp.sklad-chat.online}
OWNER=${OWNER:-Maks-T}
BRANCH=${BRANCH:-main}
SSH_KEY=${SSH_KEY:-/root/.ssh/id_ed25519_work_github}
APP=/opt/plan-app
MCP=/opt/plan-mcp
NODE_DIR=/opt/plan-node
DATA=/var/lib/plan
HUB=$DATA/hub
SRC=$DATA/src
ACCESS=/root/plan-access
ACME=/var/www/letsencrypt
NODE_VERSION=v22.24.0

say()  { printf '\n\033[1;34m== %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m%s\033[0m\n' "$*"; }
die()  { printf '\033[1;31mОшибка: %s\033[0m\n' "$*" >&2; exit 1; }
trap 'printf "\033[1;31mОстановились на строке %s: %s\033[0m\nИсправьте причину и запустите снова: сделанное не потеряется.\n" "$LINENO" "$BASH_COMMAND" >&2' ERR
as_plan() { runuser -u plan -- env HOME=$DATA GIT_TERMINAL_PROMPT=0 "$@"; }
retry() { # связь с GitHub может рваться
  local n; for n in 1 2 3 4 5; do "$@" && return 0; ((n == 5)) || { warn "Связь прервалась, повтор $n из 4"; sleep $((n * 3)); }; done; return 1
}
hgit() { as_plan git -C "$HUB" -c user.name=plan -c user.email=plan@localhost "$@"; }

[[ $EUID -eq 0 ]] || die 'запустите от root: sudo bash install.sh'
[[ $SSH_KEY == /* ]] || SSH_KEY=$PWD/$SSH_KEY
cd / # служба не может читать /root, а git и node требуют доступной текущей папки

say '1/8 Программы'
need=()
for p in git:git curl:curl ssh-keygen:openssh-client certbot:certbot nginx:nginx ffmpeg:ffmpeg; do command -v "${p%%:*}" >/dev/null || need+=("${p##*:}"); done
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
# демо-серверу свой пользователь: правила прототипа не должны дотянуться до данных платформы
id plan-demo &>/dev/null || useradd --system --home-dir /var/lib/plan-demo --no-create-home --gid plan --shell /usr/sbin/nologin plan-demo

say '3/8 Доступ к GitHub'
# один ключ на все репозитории. Другой: SSH_KEY=/путь/к/ключу bash install.sh
declare -A REPO=([hub]=retail-agent-hub [plan]=retail-agent-hub-plan [mcp]=retail-agent-hub-mcp)
KEY=$DATA/.ssh/github
[[ -f $SSH_KEY ]] || die "нет ключа $SSH_KEY. Укажите путь: SSH_KEY=/путь/к/ключу bash install.sh"
ssh-keygen -y -P '' -f "$SSH_KEY" >/dev/null 2>&1 || die "ключ $SSH_KEY защищён паролем или повреждён, служба не сможет им пользоваться"
# служба работает не от root, поэтому ей нужна своя копия ключа
install -o plan -g plan -m 600 "$SSH_KEY" $KEY
printf 'Host github.com\n  User git\n  IdentityFile %s\n  IdentitiesOnly yes\n  BatchMode yes\n  ConnectTimeout 15\n  ServerAliveInterval 15\n  ServerAliveCountMax 4\n  IPQoS none\n' "$KEY" > $DATA/.ssh/config
grep -qs '^github.com ssh-ed25519' $DATA/.ssh/known_hosts || echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' >> $DATA/.ssh/known_hosts
chown plan:plan $DATA/.ssh/*; chmod 600 $DATA/.ssh/*
url() { echo "git@github.com:$OWNER/${REPO[$1]}.git"; }
for k in hub plan mcp; do
  retry as_plan git ls-remote --exit-code "$(url $k)" "refs/heads/$BRANCH" >/dev/null || die "ключ $SSH_KEY не открывает $OWNER/${REPO[$k]}, ветка $BRANCH"
done
# пробная отправка ничего не меняет, но показывает, есть ли право записи
probe=$(as_plan mktemp -d $DATA/probe.XXXXXX); write=1
{ as_plan git -C "$probe" init -q && as_plan git -C "$probe" -c user.name=p -c user.email=p@p commit -q --allow-empty -m p &&
  as_plan git -C "$probe" push -q --dry-run "$(url hub)" HEAD:refs/heads/plan-probe; } || write=0
rm -rf "$probe"
((write)) || die "ключ $SSH_KEY не может записывать в $OWNER/${REPO[hub]}"
echo 'Все три репозитория открываются, запись в хранилище есть'

code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "https://api.github.com/repos/$OWNER/${REPO[hub]}" || true)
if [[ $code == 200 ]]; then warn "ВНИМАНИЕ: хранилище публичное, все ТЗ, снимки и ведомости видит любой. Сделайте его приватным: https://github.com/$OWNER/${REPO[hub]}/settings"
elif [[ $code != 404 ]]; then warn "Не смог проверить, приватное ли хранилище. Проверьте сами: https://github.com/$OWNER/${REPO[hub]}/settings"; fi

say '4/8 Код и данные'
for port in 8790:plan-app 8791:plan-mcp; do
  if ! systemctl is-active -q "${port##*:}" && ss -ltnH "sport = :${port%%:*}" | grep -q .; then die "порт ${port%%:*} занят другой программой"; fi
done
install -d -o plan -g plan -m 700 $SRC
fetch() { # ключ, папка
  if [[ -d $SRC/$1/.git ]]; then
    as_plan git -C $SRC/$1 remote set-url origin "$(url "$1")"
    retry as_plan git -C $SRC/$1 fetch -q --depth 1 origin "$BRANCH"
    as_plan git -C $SRC/$1 checkout -q --detach --force FETCH_HEAD
  else rm -rf ${SRC:?}/$1; retry as_plan git clone -q --depth 1 -b "$BRANCH" "$(url "$1")" $SRC/$1; fi
  rm -rf "$2.new" && mkdir -p "$2.new"
  as_plan git -C $SRC/$1 archive HEAD | tar -x -C "$2.new" --no-same-owner
  [[ -f $2.new/package.json ]] || die "в ${REPO[$1]} нет package.json в корне"
  as_plan git -C $SRC/$1 log -1 --format="${REPO[$1]}: %h %s"
}
fetch plan $APP
fetch mcp $MCP
for d in $APP.new $MCP.new; do (cd $d && PATH=$NODE_DIR/bin:$PATH npm ci --omit=dev --ignore-scripts --no-fund --no-audit --loglevel=error); done
chown -R root:root $APP.new $MCP.new && chmod -R u=rwX,go=rX $APP.new $MCP.new

env_file() { [[ -f $1 ]] || install -o plan -g plan -m 600 "$2" "$1"; }
sed "s#^PUBLIC_URL=.*#PUBLIC_URL=https://$PLAN_HOST#; s#^MCP_URL=.*#MCP_URL=https://$MCP_HOST/mcp#; s#^GIT_PUSH=.*#GIT_PUSH=1#" $APP.new/.env.example > /tmp/plan-app.env.$$
env_file $DATA/app.env /tmp/plan-app.env.$$; rm -f /tmp/plan-app.env.$$
env_file $DATA/mcp.env $MCP.new/.env.example
env_file $DATA/users.json $APP.new/config/users.example.json

# В хранилище десятки мегабайт снимков, а git не умеет продолжать прерванную загрузку.
# Поэтому сначала берём список файлов, потом сами файлы небольшими частями: полученное не теряется.
get_hub() {
  local part=$HUB.part ref=refs/remotes/origin/$BRANCH list left size=12 fails=0
  pgit() { as_plan git -C "$part" "$@"; }
  [[ -d $part/.git ]] || { as_plan git init -q -b "$BRANCH" "$part"; pgit remote add origin "$(url hub)"; }
  pgit remote set-url origin "$(url hub)"
  pgit config remote.origin.promisor true; pgit config remote.origin.partialclonefilter blob:none
  retry as_plan timeout 180 git -C "$part" fetch -q --no-tags --filter=blob:none origin "+refs/heads/$BRANCH:$ref" || return 1
  while :; do
    list=$(pgit rev-list --objects --missing=print "$ref" | sed -n 's/^?//p') || return 1
    [[ -n $list ]] || break
    left=$(wc -l <<<"$list"); echo "Загружаю данные, осталось файлов: $left"
    if head -n $size <<<"$list" | as_plan timeout 180 git -C "$part" -c fetch.negotiationAlgorithm=noop fetch -q --no-tags --no-write-fetch-head --filter=blob:none --stdin origin; then
      fails=0; ((size >= 48)) || size=$((size * 2))
    else
      fails=$((fails + 1)); ((fails < 8)) || return 1
      size=$((size > 1 ? size / 2 : 1)); warn "Связь прервалась, продолжаю частями по $size"; sleep 3
    fi
  done
  # всё получено: превращаем в обычное полное хранилище
  pgit config --unset remote.origin.promisor; pgit config --unset remote.origin.partialclonefilter
  pgit checkout -q -B "$BRANCH" --track "origin/$BRANCH" && mv "$part" $HUB
}
if [[ ! -d $HUB/.git ]]; then
  [[ ! -e $HUB ]] || die "$HUB уже есть, но это не хранилище. Проверьте папку и уберите её"
  get_hub || die 'GitHub не отдаёт данные. Запустите снова: загрузка продолжится с этого места'
  if [[ ! -d $HUB/screens ]]; then rm -rf $HUB; die "в ${REPO[hub]} нет папки screens: данные должны лежать в корне репозитория"; fi
fi
hgit remote set-url origin "$(url hub)"
echo "${REPO[hub]}: $(find $HUB/screens -name '*.json' | wc -l) карточек"

say '5/8 Службы'
if [[ -f $DATA/plan.db ]]; then
  systemctl stop plan-app
  install -d -o plan -g plan -m 700 $DATA/backup
  as_plan "$NODE_DIR/bin/node" --no-warnings -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('$DATA/plan.db').exec(\"VACUUM INTO '$DATA/backup/plan-$(date +%Y%m%d-%H%M%S).db'\")"
  # у каждого проекта своя база
  for p in $DATA/projects/*/plan.db; do
    [[ -f $p ]] || continue; n=$(basename "$(dirname "$p")")
    as_plan "$NODE_DIR/bin/node" --no-warnings -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('$p').exec(\"VACUUM INTO '$DATA/backup/project-$n-$(date +%Y%m%d-%H%M%S).db'\")"
    find $DATA/backup -name "project-$n-*.db" -printf '%T@ %p\n' | sort -rn | tail -n +6 | cut -d' ' -f2- | xargs -r rm -f
  done
  find $DATA/backup -name 'plan-*.db' -printf '%T@ %p\n' | sort -rn | tail -n +11 | cut -d' ' -f2- | xargs -r rm -f
fi
for d in $APP $MCP; do rm -rf $d.old; [[ ! -d $d ]] || mv $d $d.old; mv $d.new $d; done
units() {
  local s f
  for s in plan-app plan-mcp plan-build plan-demo; do
    f=/opt/$s/deploy/$s.service; [[ $s == plan-app || $s == plan-mcp ]] || f=$APP/deploy/$s.service
    # в прежней версии этих служб нет
    [[ -f $f ]] || { systemctl disable -q --now $s 2>/dev/null || true; rm -f /etc/systemd/system/$s.service; continue; }
    sed "s#^ExecStart=[^ ]*#ExecStart=$NODE_DIR/bin/node#; s#^ProtectHome=.*#ProtectHome=true\nInaccessiblePaths=-/var/www#" "$f" > /etc/systemd/system/$s.service
  done
  systemctl daemon-reload; systemctl enable -q plan-app plan-mcp; systemctl restart plan-app plan-mcp
  # без сборки и демо-сервера платформа работает, поэтому их сбой обновление не отменяет
  for s in plan-build plan-demo; do
    [[ ! -f /etc/systemd/system/$s.service ]] || { systemctl enable -q $s && systemctl restart $s; } || warn "Служба $s не запустилась: journalctl -u $s"
  done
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
# один раз: листы «Как в прототипе» и комментарии на них. Копия базы уже сделана, служба работает
schemes() { (cd $APP && as_plan env PLAN_ENV=$DATA/app.env "$NODE_DIR/bin/node" --no-warnings src/cli.ts processes clean "$@"); }
if old=$(schemes) && [[ $old != *'Старых листов нет'* ]]; then
  echo "$old" | head -n 4
  if schemes yes >/dev/null; then echo 'Старые листы убраны'; systemctl restart plan-app; healthy || warn 'plan-app отвечает не сразу: journalctl -u plan-app'; else warn 'Старые листы не убраны, повторить: plan processes clean yes'; fi
fi

cat > /usr/local/bin/plan <<W
#!/bin/sh
# plan update: обновить из GitHub. plan load: показать, что изменит папка inbox из хаба, plan load yes: занести. plan tidy: убрать старые обсуждения, сначала показать. plan ai key: ключ помощника. plan password vitaly, plan token add agent-vitaly, plan guide vitaly, plan user add anastasia Анастасия Дизайнер, plan screen delete 130, plan clean 41, plan accept maxim 3 6: принять, plan unaccept maxim 3 6: снять согласование, обе сначала показывают
if [ "\$1" = update ]; then t=\$(mktemp) && cp $APP/deploy/install.sh "\$t" && exec bash "\$t"; fi
cd $APP || exit 1
runuser -u plan -- env HOME=$DATA PLAN_ENV=$DATA/app.env $NODE_DIR/bin/node --no-warnings src/cli.ts "\$@" || exit \$?
# список участников служба читает при запуске, а после удаления заново собирает файлы хаба
case "\$1" in user|screen|clean|archive|processes|blocks|tidy|ai) [ -z "\$2" ] || systemctl restart plan-app;; talks|accept|unaccept) for a; do :; done; [ "\$a" != yes ] || systemctl restart plan-app;; esac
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
  https_block "$PLAN_HOST" 301m
  cat <<'N'

    gzip on;
    gzip_proxied any;
    gzip_types text/css text/javascript application/json image/svg+xml;

    location / {
        proxy_pass http://127.0.0.1:8790;
        proxy_request_buffering off;
        proxy_read_timeout 900s;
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
        proxy_read_timeout 100s;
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
echo "Версия платформы: $(sed -n 's/.*"version": "\([0-9.]*\)".*/\1/p' $APP/package.json)"
printf '\n\033[1;32mГотово: https://%s\033[0m\nMCP: https://%s/mcp\n' "$PLAN_HOST" "$MCP_HOST"
[[ ! -d $ACCESS ]] || echo "Отправьте файлы из $ACCESS участникам лично, затем удалите папку: rm -r $ACCESS"
