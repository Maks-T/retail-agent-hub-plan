import { DatabaseSync } from 'node:sqlite'
import { schema } from './schema.ts'

export type Db = DatabaseSync

export function openDb(path: string): Db {
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS screens (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, grp TEXT NOT NULL, priority INTEGER, sort REAL NOT NULL,
      base TEXT NOT NULL DEFAULT '', dev TEXT NOT NULL DEFAULT 'none', spec_changed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS editions (
      id INTEGER PRIMARY KEY, screen_id TEXT NOT NULL REFERENCES screens(id), n INTEGER NOT NULL, status TEXT NOT NULL,
      skip INTEGER NOT NULL DEFAULT 0, phone_sha TEXT, tablet_sha TEXT, spec TEXT NOT NULL, kit_n INTEGER, why TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL, at TEXT NOT NULL, accepted_at TEXT, reason TEXT, UNIQUE(screen_id, n)
    );
    -- одно открытое предложение и одна актуальная редакция на экран: гарантирует сама база
    CREATE UNIQUE INDEX IF NOT EXISTS one_open ON editions(screen_id) WHERE status = 'proposed';
    CREATE UNIQUE INDEX IF NOT EXISTS one_actual ON editions(screen_id) WHERE status = 'accepted';
    CREATE TABLE IF NOT EXISTS votes (
      edition_id INTEGER NOT NULL REFERENCES editions(id), user_id TEXT NOT NULL, vote TEXT NOT NULL, reason TEXT, at TEXT NOT NULL,
      PRIMARY KEY (edition_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY, screen_id TEXT NOT NULL REFERENCES screens(id), text TEXT NOT NULL, author TEXT NOT NULL,
      at TEXT NOT NULL, edited_at TEXT, files TEXT NOT NULL DEFAULT '[]',
      parent_id INTEGER REFERENCES notes(id), resolved_at TEXT, resolved_by TEXT
    );
    CREATE INDEX IF NOT EXISTS notes_screen ON notes(screen_id);
    CREATE TABLE IF NOT EXISTS mentions (
      note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE, user_id TEXT NOT NULL, done_at TEXT, PRIMARY KEY (note_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS polls (
      id INTEGER PRIMARY KEY, screen_id TEXT NOT NULL REFERENCES screens(id), question TEXT NOT NULL, options TEXT NOT NULL, multi INTEGER NOT NULL,
      author TEXT NOT NULL, at TEXT NOT NULL, closed_at TEXT, closed_by TEXT
    );
    CREATE INDEX IF NOT EXISTS polls_screen ON polls(screen_id);
    CREATE TABLE IF NOT EXISTS poll_votes (
      poll_id INTEGER NOT NULL REFERENCES polls(id), user_id TEXT NOT NULL, choices TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (poll_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, screen_id TEXT NOT NULL REFERENCES screens(id), user_id TEXT NOT NULL, at TEXT NOT NULL, wish TEXT NOT NULL, fields TEXT NOT NULL,
      status TEXT NOT NULL, spec TEXT NOT NULL, why TEXT NOT NULL, note TEXT NOT NULL, agent TEXT, filled_at TEXT
    );
    CREATE TABLE IF NOT EXISTS stages (id INTEGER PRIMARY KEY AUTOINCREMENT, n INTEGER NOT NULL, title TEXT NOT NULL, due TEXT, note TEXT NOT NULL DEFAULT '', done_at TEXT);
    -- блок: приоритет с пояснениями. Отдельно от stages, чтобы прежняя версия видела обычный план
    CREATE TABLE IF NOT EXISTS blocks (stage_id INTEGER PRIMARY KEY, key TEXT, gives TEXT NOT NULL DEFAULT '', ready TEXT NOT NULL DEFAULT '', launch INTEGER NOT NULL DEFAULT 1, depends TEXT NOT NULL DEFAULT '[]', process TEXT NOT NULL DEFAULT '[]');
    -- часы и факт блока, настройки расчёта и исходный план
    CREATE TABLE IF NOT EXISTS block_work (stage_id INTEGER PRIMARY KEY, hours REAL, spent REAL, left_h REAL, fresh INTEGER NOT NULL DEFAULT 0, began TEXT, ended TEXT, proto TEXT, aside INTEGER NOT NULL DEFAULT 0, touched TEXT, by TEXT);
    CREATE TABLE IF NOT EXISTS project (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS plan_archive (stage_id INTEGER PRIMARY KEY, data TEXT NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS stage_screens (stage_id INTEGER NOT NULL REFERENCES stages(id), screen_id TEXT NOT NULL REFERENCES screens(id), PRIMARY KEY (stage_id, screen_id));
    -- отложенные экраны: в плане их нет, ТЗ и обсуждение остаются. back: когда вернуться, was: где стоял
    CREATE TABLE IF NOT EXISTS backlog (screen_id TEXT PRIMARY KEY REFERENCES screens(id), why TEXT NOT NULL, back TEXT NOT NULL DEFAULT '', was TEXT NOT NULL DEFAULT '', by TEXT NOT NULL, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS links (
      id INTEGER PRIMARY KEY AUTOINCREMENT, from_id TEXT NOT NULL REFERENCES screens(id), action TEXT NOT NULL, to_id TEXT REFERENCES screens(id),
      note TEXT NOT NULL DEFAULT '', source TEXT, sort INTEGER NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_link ON links(from_id, action, coalesce(to_id, ''));
    CREATE INDEX IF NOT EXISTS links_to ON links(to_id);
    CREATE TABLE IF NOT EXISTS flow_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, parent_id INTEGER REFERENCES flow_groups(id), sort INTEGER NOT NULL, x INTEGER, y INTEGER, author TEXT NOT NULL, at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS flow_undo (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, at TEXT NOT NULL, label TEXT NOT NULL, rows TEXT NOT NULL, undone INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS flow_places (screen_id TEXT PRIMARY KEY REFERENCES screens(id), group_id INTEGER NOT NULL REFERENCES flow_groups(id), x INTEGER, y INTEGER);
    -- место карточки соседней группы на схеме другой группы. key: «группа, сторона, сосед», например 3<12
    CREATE TABLE IF NOT EXISTS flow_near (key TEXT PRIMARY KEY, group_id INTEGER NOT NULL REFERENCES flow_groups(id), near_id INTEGER NOT NULL REFERENCES flow_groups(id), x INTEGER NOT NULL, y INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tables (id TEXT PRIMARY KEY, title TEXT NOT NULL, sort INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS table_versions (
      table_id TEXT NOT NULL REFERENCES tables(id), n INTEGER NOT NULL, data TEXT NOT NULL, why TEXT NOT NULL, summary TEXT NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (table_id, n)
    );
    CREATE TABLE IF NOT EXISTS files (sha TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL);
    -- кусочки прототипа. Отдельно от редакций, чтобы прежняя версия платформы работала на этой же базе
    CREATE TABLE IF NOT EXISTS pieces (edition_id INTEGER PRIMARY KEY, screen_id TEXT NOT NULL, n INTEGER NOT NULL, sha TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS builds (n INTEGER PRIMARY KEY, kind TEXT NOT NULL, screen TEXT, key TEXT NOT NULL, parts TEXT NOT NULL, versions TEXT NOT NULL, broken TEXT NOT NULL, size INTEGER NOT NULL, published INTEGER NOT NULL DEFAULT 0, author TEXT NOT NULL, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS note_places (note_id INTEGER PRIMARY KEY, build INTEGER NOT NULL, state TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL);
    -- место указали в ширине планшета. Отдельно: колонок в прежние таблицы не добавляем
    CREATE TABLE IF NOT EXISTS wide_places (note_id INTEGER PRIMARY KEY);
    -- область в прототипе: ширина и высота, угол лежит в note_places
    CREATE TABLE IF NOT EXISTS area_places (note_id INTEGER PRIMARY KEY, w REAL NOT NULL, h REAL NOT NULL);
    -- область, стрелка и точка внутри блока: x и y от угла блока node, без него от угла листа. at_x, at_y: что записано в scheme_places
    CREATE TABLE IF NOT EXISTS scheme_shapes (note_id INTEGER PRIMARY KEY, kind TEXT NOT NULL, node TEXT, x INTEGER NOT NULL, y INTEGER NOT NULL, w INTEGER, h INTEGER, to_node TEXT, to_x INTEGER, to_y INTEGER, at_x INTEGER NOT NULL, at_y INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS scheme_places (note_id INTEGER PRIMARY KEY, process TEXT NOT NULL, sheet TEXT NOT NULL, node TEXT, title TEXT, x INTEGER, y INTEGER);
    CREATE TABLE IF NOT EXISTS views (piece TEXT NOT NULL, screen_id TEXT NOT NULL, state TEXT NOT NULL, side TEXT NOT NULL, theme TEXT NOT NULL, sha TEXT NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (piece, screen_id, state, side, theme));
    CREATE TABLE IF NOT EXISTS prototypes (n INTEGER PRIMARY KEY, sha TEXT NOT NULL, why TEXT NOT NULL, author TEXT NOT NULL, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL, screen_id TEXT, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS seen (user_id TEXT PRIMARY KEY, event_id INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS passwords (user_id TEXT PRIMARY KEY, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS prefs (user_id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, label TEXT NOT NULL, at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created TEXT NOT NULL, used TEXT);
  `)
  db.exec(schema)
  // базы, созданные до появления веток и замечаний. issue: вид замечания, у обычных комментариев пусто
  const has = new Set((db.prepare('PRAGMA table_info(notes)').all() as { name: string }[]).map((c) => c.name))
  for (const [c, type] of [['parent_id', 'INTEGER REFERENCES notes(id)'], ['resolved_at', 'TEXT'], ['resolved_by', 'TEXT'], ['issue', 'TEXT'], ['state', 'TEXT'], ['urgent', 'INTEGER'], ['doer', 'TEXT'], ['ed_n', 'INTEGER'], ['reactions', "TEXT NOT NULL DEFAULT '{}'"], ['ref', 'TEXT'], ['decision', 'TEXT'], ['spot', 'TEXT'], ['shots', 'TEXT'], ['theme', 'TEXT'], ['mark', 'TEXT'], ['quote', 'INTEGER']]) if (!has.has(c)) db.exec(`ALTER TABLE notes ADD COLUMN ${c} ${type}`)
  // и до общих тем: опрос может стоять в теме
  if (!(db.prepare('PRAGMA table_info(polls)').all() as { name: string }[]).some((c) => c.name === 'theme_id')) db.exec('ALTER TABLE polls ADD COLUMN theme_id INTEGER')
  // и до появления страницы UI kit
  if (!(db.prepare('PRAGMA table_info(editions)').all() as { name: string }[]).some((c) => c.name === 'page_sha')) db.exec('ALTER TABLE editions ADD COLUMN page_sha TEXT')
  // и до пометки «экран не нужен» у связей
  if (!(db.prepare('PRAGMA table_info(links)').all() as { name: string }[]).some((c) => c.name === 'no_screen')) db.exec('ALTER TABLE links ADD COLUMN no_screen INTEGER NOT NULL DEFAULT 0')
  return db
}
