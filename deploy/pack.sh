#!/usr/bin/env bash
# Архив для загрузки в GitHub: увеличивает номер версии и ставит время сборки.
# Запуск: deploy/pack.sh куда.zip [patch|minor|major]
#   patch  1.2.0 → 1.2.1  обычное обновление, в том числе с новыми мелкими возможностями (по умолчанию)
#   minor  1.2.9 → 1.3.0  крупный этап: новый раздел или большая переделка
#   major  1.3.0 → 2.0.0  после обновления нужны действия на сервере или у участников
set -euo pipefail
out=$(realpath -m "${1:?Укажите файл архива}"); part=${2:-patch}; cd "$(dirname "$0")/.."
PART=$part node -e "const f=require('fs'),i=['major','minor','patch'].indexOf(process.env.PART);if(i<0){console.error('patch, minor или major');process.exit(1)}const p=JSON.parse(f.readFileSync('package.json','utf8'));p.version=p.version.split('.').map((x,k)=>k<i?+x:k===i?+x+1:0).join('.');p.released=new Date().toISOString();f.writeFileSync('package.json',JSON.stringify(p,null,2)+'\n');console.log('Версия '+p.version)"
rm -f "$out.new.zip"; zip -qr "$out.new.zip" . -x 'node_modules/*' 'data/*' 'config/users.json' '.env' '.git/*'
unzip -tq "$out.new.zip"; mv "$out.new.zip" "$out"
