#!/usr/bin/env bash
# Архив для загрузки в GitHub: увеличивает номер версии, ставит время сборки. Запуск: deploy/pack.sh куда.zip
set -euo pipefail
out=$(realpath -m "${1:?Укажите файл архива}"); cd "$(dirname "$0")/.."
node -e "const f=require('fs'),p=JSON.parse(f.readFileSync('package.json','utf8')),v=p.version.split('.');v[1]=+v[1]+1;v[2]=0;p.version=v.join('.');p.released=new Date().toISOString();f.writeFileSync('package.json',JSON.stringify(p,null,2)+'\n');console.log('Версия '+v.slice(0,2).join('.'))"
rm -f "$out.new.zip"; zip -qr "$out.new.zip" . -x 'node_modules/*' 'data/*' 'config/users.json' '.env' '.git/*'
unzip -tq "$out.new.zip"; mv "$out.new.zip" "$out"
