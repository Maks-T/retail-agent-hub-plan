# Показ схем процессов

- `cad-blueprint.iife.js`: библиотека `cad-blueprint`, лицензия MPL-2.0 (`cad-blueprint.LICENSE.txt`). Собрана без изменений из `Maks-T/cad-blueprint@c679abf` командой `pnpm build`, там же исходный код.
- `adapter.js`: превращает `processes/П1.json` в чертёж. Перенос текста по словам и стили, которые платформа не разрешает вставлять в страницу, живут здесь, а не в библиотеке.
- `page.js`: страница «Процессы».

Источник схем один: Penpot. Обновить: `plan processes файл.penpot` на сервере.
