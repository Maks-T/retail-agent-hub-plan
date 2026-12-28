#!/usr/bin/env bash
# Проверка сервера перед установкой. Только чтение, секреты не выводятся. Запуск: sudo bash audit.sh
h() { printf '\n== %s\n' "$*"; }
[ "$(id -u)" = 0 ] || echo 'ВНИМАНИЕ: запущено не от root, часть данных будет неполной'
h Система; grep PRETTY_NAME /etc/os-release; uname -rm; uptime; timedatectl 2>/dev/null | grep -E 'Time zone|synchronized'
h Память; free -h
h Диск; df -h / /var /opt 2>/dev/null | sort -u
h Программы; for p in node npm git unzip curl nginx certbot ssh-keygen docker; do printf '%-11s %s\n' "$p" "$(command -v $p || echo нет)"; done; node -v 2>/dev/null; git --version 2>/dev/null; nginx -v 2>&1; certbot --version 2>&1 | tail -1
h 'Порты, которые слушают'; ss -ltnpH | awk '{print $4, $6}' | sort -u
h 'Порты платформы 8790 и 8791'; ss -ltnpH | grep -E ':(8790|8791)\b' || echo свободны
h 'Следы прошлой установки'; ls -ld /opt/plan-* /var/lib/plan /root/plan-access /etc/systemd/system/plan-* 2>/dev/null || echo нет; id plan 2>/dev/null || echo 'пользователя plan нет'
h 'Службы: работают'; systemctl list-units --type=service --state=running --no-legend --plain | awk '{print $1}' | grep -vE '^(systemd|user@|getty|serial|dbus|polkit)' | tr '\n' ' '
h 'Службы: с ошибкой'; systemctl --failed --no-legend --plain || true
h Nginx; nginx -t 2>&1 | tail -5; ls -l /etc/nginx/sites-enabled /etc/nginx/conf.d | awk '{print $1, $3, $9, $10, $11}'; nginx -T 2>/dev/null | grep -E '^\s*server_name' | sort -u
h Сертификаты; certbot certificates 2>/dev/null | grep -E 'Certificate Name|Domains|Expiry'; systemctl list-timers --all --no-legend 2>/dev/null | grep -i certbot
h Домены; ip=$(curl -4 -s -m 8 https://api.ipify.org || true); echo "адрес сервера: ${ip:-не определён}"; for d in plan mcp app; do echo "$d.sklad-chat.online -> $(getent ahosts $d.sklad-chat.online | awk '{print $1}' | sort -u | tr '\n' ' ')"; done
h Брандмауэр; ufw status 2>/dev/null || echo 'ufw нет'
h 'Доступ наружу'; for u in https://github.com https://nodejs.org https://registry.npmjs.org; do printf '%s %s\n' "$u" "$(curl -s -o /dev/null -m 10 -w '%{http_code}' $u)"; done; timeout 5 bash -c '</dev/tcp/github.com/22' 2>/dev/null && echo 'github.com:22 открыт' || echo 'github.com:22 ЗАКРЫТ'
h 'Больше всего памяти'; ps -eo user:14,rss,comm --sort=-rss | head -9 | awk 'NR==1{print;next}{printf "%-14s %5d МБ %s\n",$1,$2/1024,$3}'
h 'Вход по SSH'; sshd -T 2>/dev/null | grep -E '^(port|permitrootlogin|passwordauthentication|pubkeyauthentication) '
h 'Обновления и перезагрузка'; apt list --upgradable 2>/dev/null | grep -c upgradable; [ -f /var/run/reboot-required ] && echo 'нужна перезагрузка' || echo 'перезагрузка не нужна'
h Готово
