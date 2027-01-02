/**
 * Таблицы новых разделов. Прежние не меняем: версия 1.10.0 открывает эту же базу и про них не знает.
 * file: в каком файле хаба лежит таблица. Без него: личное или временное, в хаб не пишем.
 */
export const NEW: { table: string; file?: string; sql: string; order?: string }[] = [
  // решение про деньги или правила: принимает архитектор, заказчик получает отдельное уведомление
  { table: 'weighty', file: 'weighty.jsonl', sql: 'edition_id INTEGER PRIMARY KEY, by TEXT NOT NULL, at TEXT NOT NULL' },
  // конец стрелки в прототипе, начало лежит в note_places
  { table: 'arrow_places', file: 'arrow-places.jsonl', sql: 'note_id INTEGER PRIMARY KEY, x REAL NOT NULL, y REAL NOT NULL' },
  // какое окно было открыто под отметкой: название, отпечаток кнопок и что нажали, чтобы его открыть
  { table: 'note_views', file: 'note-views.jsonl', sql: 'note_id INTEGER PRIMARY KEY, layer TEXT NOT NULL, sign TEXT NOT NULL, steps TEXT NOT NULL' },
  // отметка стоит на виде для компьютера. Прежняя версия про неё не знает и показывает как планшет
  { table: 'desk_places', file: 'desk-places.jsonl', sql: 'note_id INTEGER PRIMARY KEY' },
  // постоянные номера пунктов ТЗ: №44-п2. Пункт убрали, номер другому не отдаём
  { table: 'points', file: 'points.jsonl', sql: 'screen_id TEXT NOT NULL, n INTEGER NOT NULL, field TEXT NOT NULL, text TEXT NOT NULL, gone INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (screen_id, n)' },
  // чем закончилась ветка: решено, неактуально, повтор
  { table: 'closes', file: 'closes.jsonl', sql: "note_id INTEGER PRIMARY KEY, reason TEXT NOT NULL, same_as INTEGER, by TEXT NOT NULL, at TEXT NOT NULL" },
  // откуда пришло: веб, агент, позже Telegram. kind: note или edition
  { table: 'sources', file: 'sources.jsonl', sql: 'kind TEXT NOT NULL, ref INTEGER NOT NULL, source TEXT NOT NULL, url TEXT, PRIMARY KEY (kind, ref)' },
  // экран в архиве, его адрес ведёт на другой
  { table: 'moved', file: 'moved.jsonl', sql: 'screen_id TEXT PRIMARY KEY, to_id TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL' },
  // быстрая правка: место, просьба, ход работы и вариант
  { table: 'fixes', file: 'fixes.jsonl', sql: 'id INTEGER PRIMARY KEY AUTOINCREMENT, screen_id TEXT, process TEXT, state TEXT NOT NULL, text TEXT NOT NULL, place TEXT, shot TEXT, author TEXT NOT NULL, at TEXT NOT NULL, files TEXT, about TEXT, build INTEGER, done_by TEXT, done_at TEXT, kind TEXT NOT NULL DEFAULT \'fix\', editions TEXT' },
  // по каким обсуждениям правка. closed: ветку закрыло «Принять», при возврате она откроется снова
  { table: 'fix_notes', file: 'fix-notes.jsonl', sql: 'note_id INTEGER NOT NULL, fix_id INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (note_id, fix_id)' },
  // вопросы агента и сверка с процессом. kind: ask вопрос, process расхождение, fits расхождения нет. mark: пометка на схеме
  { table: 'fix_questions', file: 'fix-questions.jsonl', sql: 'id INTEGER PRIMARY KEY AUTOINCREMENT, fix_id INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, options TEXT NOT NULL, note_id INTEGER, asked INTEGER, process TEXT, node TEXT, step TEXT, suggest TEXT, draft INTEGER, mark INTEGER, answer TEXT, by TEXT, at TEXT NOT NULL, done_at TEXT' },
  // кто работает над правкой: участник-агент. tool больше не заполняем, старое стираем при запуске
  { table: 'fix_agents', file: 'fix-agents.jsonl', sql: 'fix_id INTEGER PRIMARY KEY, who TEXT, tool TEXT' },
  // ТЗ, которое меняется вместе с экраном: поля до правки и после
  { table: 'fix_specs', file: 'fix-specs.jsonl', sql: 'fix_id INTEGER NOT NULL, screen_id TEXT NOT NULL, was TEXT NOT NULL, next TEXT NOT NULL, PRIMARY KEY (fix_id, screen_id)' },
  { table: 'fix_links', sql: 'hash TEXT PRIMARY KEY, fix_id INTEGER NOT NULL, expires TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, by TEXT NOT NULL, opened TEXT' },
  { table: 'fix_events', file: 'fix-events.jsonl', sql: 'id INTEGER PRIMARY KEY AUTOINCREMENT, fix_id INTEGER NOT NULL, round INTEGER NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL DEFAULT \'\', state TEXT NOT NULL, own INTEGER NOT NULL DEFAULT 0' },
  // состав прототипа: части и их состояния
  { table: 'parts', file: 'parts.jsonl', sql: 'id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, about TEXT NOT NULL DEFAULT \'\', screens TEXT NOT NULL, blocks TEXT NOT NULL, state TEXT NOT NULL DEFAULT \'on\', sort INTEGER NOT NULL DEFAULT 0' },
  { table: 'part_sets', file: 'part-sets.jsonl', sql: 'id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, states TEXT NOT NULL, state TEXT NOT NULL, note_id INTEGER, was TEXT, by TEXT NOT NULL, at TEXT NOT NULL, done_by TEXT' },
  { table: 'part_mine', sql: 'user_id TEXT PRIMARY KEY, states TEXT NOT NULL' },
  // провайдеры: ключ зашифрован, в хаб не пишем ничего
  { table: 'providers', sql: 'id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT NOT NULL, type TEXT NOT NULL, url TEXT NOT NULL, key TEXT, model TEXT NOT NULL, sort INTEGER NOT NULL, on_ INTEGER NOT NULL DEFAULT 1, data INTEGER NOT NULL DEFAULT 0, free INTEGER NOT NULL DEFAULT 0, rest TEXT, error TEXT, error_at TEXT' },
  // запасные ключи того же сервиса: у каждого свой лимит
  { table: 'provider_keys', sql: 'id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, origin TEXT NOT NULL, title TEXT NOT NULL, key TEXT NOT NULL' },
  // лимиты ключа, если тариф другой. 0: без ограничения
  { table: 'key_limits', sql: 'gate TEXT PRIMARY KEY, rpm INTEGER NOT NULL, together INTEGER NOT NULL, tokens_day INTEGER NOT NULL' },
  { table: 'provider_use', sql: 'provider_id INTEGER NOT NULL, month TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (provider_id, month)' },
  // личный разговор с помощником видит только сам человек
  { table: 'chats', sql: 'id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, about TEXT, provider TEXT, at TEXT NOT NULL' },
  { table: 'articles', file: 'articles.jsonl', sql: 'id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT, title TEXT NOT NULL, section TEXT NOT NULL, who TEXT NOT NULL DEFAULT \'\', lang TEXT NOT NULL DEFAULT \'ru\', url TEXT, text TEXT NOT NULL DEFAULT \'\', about TEXT NOT NULL DEFAULT \'\', author TEXT NOT NULL, at TEXT NOT NULL, edited TEXT, broken TEXT, checked TEXT' },
  { table: 'article_reads', sql: 'article_id INTEGER NOT NULL, user_id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (article_id, user_id)' },
  // версии схем: черновик, действующая, прежние
  { table: 'scheme_versions', file: 'scheme-versions.jsonl', sql: 'id INTEGER PRIMARY KEY AUTOINCREMENT, process TEXT NOT NULL, n INTEGER NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL, why TEXT NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL, by TEXT, done_at TEXT, UNIQUE (process, n)' },
  // загрузка из папки inbox кнопкой: что занесли и что вернуть
  { table: 'loads', sql: 'id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, by TEXT NOT NULL, log TEXT NOT NULL, back TEXT NOT NULL, undone TEXT' },
]
export const schema = `${NEW.map((t) => `CREATE TABLE IF NOT EXISTS ${t.table} (${t.sql});`).join('\n')}\nUPDATE fix_agents SET tool = NULL WHERE tool IS NOT NULL;`
