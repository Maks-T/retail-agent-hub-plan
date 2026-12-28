#!/usr/bin/env bash
# Почему рвётся связь с GitHub. Настройки не меняет. Около 2 минут. Запуск от root: bash netcheck.sh
KEY=${SSH_KEY:-/root/.ssh/id_ed25519_work_github}
REPO=${REPO:-git@github.com:Maks-T/retail-agent-hub.git}
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
h() { printf '\n== %s\n' "$*"; }
command -v ping >/dev/null || echo 'ping не установлен: проверки потерь и размера пакета не считаются (apt install iputils-ping)'
h 'Сетевые настройки'
dev=$(ip route get 1.1.1.1 2>/dev/null | sed -n 's/.* dev \([^ ]*\).*/\1/p' | head -1)
echo "интерфейс $dev, MTU $(cat "/sys/class/net/$dev/mtu" 2>/dev/null)"
sysctl net.ipv4.tcp_mtu_probing net.ipv4.tcp_congestion_control net.core.default_qdisc net.ipv4.tcp_ecn 2>/dev/null
ip -s link show "$dev" 2>/dev/null | tail -5
h 'Адреса GitHub'
getent ahosts github.com | awk '{print $1}' | sort -u; grep -n github /etc/hosts || echo 'в /etc/hosts записей нет'
h 'Потери пакетов'
for x in github.com ssh.github.com 1.1.1.1; do echo "$x: $(ping -4 -q -c 15 -i 0.3 -W 2 $x 2>&1 | tail -2 | tr '\n' ' ')" & done; wait
h 'Размер пакета до github.com'
for s in 1472 1452 1412 1372 1252; do if ping -4 -q -M 'do' -s $s -c 2 -W 2 github.com >/dev/null 2>&1; then echo "$((s + 28)): проходит"; else echo "$((s + 28)): НЕ проходит"; fi; done
h 'HTTPS'
for u in https://github.com https://api.github.com https://codeload.github.com https://objects.githubusercontent.com https://raw.githubusercontent.com https://registry.npmjs.org; do
  curl -4 -s -o /dev/null -m 12 -w "$u код %{http_code}, соединение %{time_connect} с, TLS %{time_appconnect} с, всего %{time_total} с\n" $u &
done; wait
h 'Порты'
for x in github.com/22 github.com/443 ssh.github.com/443; do timeout 6 bash -c "</dev/tcp/$x" 2>/dev/null && echo "$x открыт" || echo "$x ЗАКРЫТ"; done
h 'Загрузка 26 МБ из GitHub по SSH, до 40 секунд на способ'
try() { # название, параметры ssh
  local n=$1 b=$SECONDS rc=0; shift
  GIT_SSH_COMMAND="ssh -F /dev/null -i $KEY -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=$T/known -o ConnectTimeout=10 -o ServerAliveInterval=5 -o ServerAliveCountMax=3 $*" \
    timeout 40 git clone -q --bare --progress "$REPO" "$T/repo" >"$T/log" 2>&1 || rc=$?
  if ((rc == 0)); then echo "$n: УСПЕХ за $((SECONDS - b)) с"; else echo "$n: обрыв через $((SECONDS - b)) с. $(tr '\r' '\n' <"$T/log" | grep -E 'Receiving' | tail -1) $(tr '\r' '\n' <"$T/log" | grep -iE 'timeout|denied|fatal|reset|closed' | head -1)"; fi
  rm -rf "$T/repo"
}
try 'обычный'
try 'без метки QoS' -o IPQoS=none
try 'через порт 443' -o IPQoS=none -o HostName=ssh.github.com -o Port=443
h 'Скорость с другого адреса'
curl -4 -s -o /dev/null -m 25 -w 'nodejs.org: %{size_download} байт, %{speed_download} байт/с, код %{http_code}\n' https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-x64.tar.gz
h Готово
