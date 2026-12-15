/**
 * Просмотр JSON-логов приложения в читаемом виде, с фильтрами.
 *
 *   scripts/logs.sh --level warn --since 2h
 *   scripts/logs.sh --user 5 --since 1d
 *   scripts/logs.sh --ticket 12
 *   scripts/logs.sh --event access.denied
 *   scripts/logs.sh --grep timeout --tail 50
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;
type Level = (typeof LEVELS)[number];
const NUMERIC_LEVEL: Record<number, Level> = { 10: 'trace', 20: 'debug', 30: 'info', 40: 'warn', 50: 'error', 60: 'fatal' };

export interface ViewerOptions {
  dir: string;
  file?: string;
  stdin: boolean;
  level: Level;
  since: Date | null;
  grep: string | null;
  event: string | null;
  user: number | null;
  ticket: number | null;
  tail: number;
  raw: boolean;
  color: boolean;
  help: boolean;
}

export interface LogEntry {
  [key: string]: unknown;
  level?: string | number;
  time?: string;
  msg?: string;
  event?: string;
}

const HELP = `Использование: logs.sh [опции]
  --level LEVEL    минимальный уровень: trace|debug|info|warn|error|fatal (по умолчанию info)
  --since X        за период: 30m, 2h, 1d или дата 2026-11-16 (по умолчанию — всё)
  --user ID        записи по пользователю (внутренний userId из БД)
  --ticket N       записи по заявке (номер или ticketId)
  --event PREFIX   по имени события, например ticket. или access.denied
  --grep TEXT      подстрока в строке лога
  --tail N         последние N записей (по умолчанию 200)
  --raw            вывод JSON как есть
  --color          цветной вывод
`;

export function parseSince(value: string, now = new Date()): Date | null {
  const rel = /^(\d+)([mhd])$/.exec(value);
  if (rel) {
    const n = Number(rel[1]);
    const ms = rel[2] === 'm' ? 60_000 : rel[2] === 'h' ? 3_600_000 : 86_400_000;
    return new Date(now.getTime() - n * ms);
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env, now = new Date()): ViewerOptions {
  const opts: ViewerOptions = {
    dir: env.LOG_DIR || '/var/log/helpdesk',
    stdin: false,
    level: 'info',
    since: null,
    grep: null,
    event: null,
    user: null,
    ticket: null,
    tail: 200,
    raw: false,
    color: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`Для ${a} нужно значение`);
      return v;
    };
    switch (a) {
      case '--level': {
        const v = next() as Level;
        if (!LEVELS.includes(v)) throw new Error(`Неизвестный уровень: ${v}`);
        opts.level = v;
        break;
      }
      case '--since': {
        const v = next();
        const d = parseSince(v, now);
        if (!d) throw new Error(`Не удалось разобрать период: ${v}`);
        opts.since = d;
        break;
      }
      case '--user':
        opts.user = Number(next());
        break;
      case '--ticket':
        opts.ticket = Number(next());
        break;
      case '--event':
        opts.event = next();
        break;
      case '--grep':
        opts.grep = next();
        break;
      case '--tail':
        opts.tail = Math.max(1, Number(next()) || 200);
        break;
      case '--file':
        opts.file = next();
        break;
      case '--dir':
        opts.dir = next();
        break;
      case '--stdin':
        opts.stdin = true;
        break;
      case '--raw':
        opts.raw = true;
        break;
      case '--color':
        opts.color = true;
        break;
      case '-h':
      case '--help':
        opts.help = true;
        break;
      default:
        throw new Error(`Неизвестный параметр: ${a}`);
    }
  }
  return opts;
}

export function levelOf(entry: LogEntry): Level {
  if (typeof entry.level === 'number') return NUMERIC_LEVEL[entry.level] ?? 'info';
  return LEVELS.includes(entry.level as Level) ? (entry.level as Level) : 'info';
}

export function parseLine(line: string): LogEntry | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return typeof parsed === 'object' && parsed !== null ? (parsed as LogEntry) : null;
  } catch {
    return { level: 'info', msg: trimmed }; // не-JSON строка (например, stderr Node)
  }
}

export function matches(entry: LogEntry, raw: string, o: ViewerOptions): boolean {
  if (LEVELS.indexOf(levelOf(entry)) < LEVELS.indexOf(o.level)) return false;
  if (o.since) {
    const t = entry.time ? new Date(entry.time) : null;
    if (!t || Number.isNaN(t.getTime()) || t < o.since) return false; // строки без времени при фильтре по периоду скрываются
  }
  if (o.event && !(typeof entry.event === 'string' && entry.event.startsWith(o.event))) return false;
  if (o.user !== null && entry.userId !== o.user && entry.actorId !== o.user && entry.adminId !== o.user) return false;
  if (o.ticket !== null && entry.number !== o.ticket && entry.ticketId !== o.ticket) return false;
  if (o.grep && !raw.toLowerCase().includes(o.grep.toLowerCase())) return false;
  return true;
}

const HIDDEN = new Set(['app', 'level', 'time', 'msg', 'event', 'err', 'reqId']);
const COLORS: Record<Level, string> = { trace: '90', debug: '90', info: '32', warn: '33', error: '31', fatal: '35' };

export function formatEntry(entry: LogEntry, color = false): string {
  const level = levelOf(entry);
  const time = entry.time ? entry.time.replace('T', ' ').replace(/\.\d+Z$/, 'Z') : '';
  const lvl = level.toUpperCase().padEnd(5);
  const head = color ? `\u001b[${COLORS[level]}m${lvl}\u001b[0m` : lvl;
  const fields = Object.entries(entry)
    .filter(([k, v]) => !HIDDEN.has(k) && v !== undefined && v !== null)
    .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' ');
  const lines = [`${time} ${head} ${entry.event ? `[${entry.event}] ` : ''}${entry.msg ?? ''}${fields ? `  ${fields}` : ''}`.trimEnd()];
  const err = entry.err as { type?: string; message?: string; stack?: string } | undefined;
  if (err && typeof err === 'object') lines.push(`    ↳ ${err.type ?? 'Error'}: ${err.message ?? ''}`);
  return lines.join('\n');
}

export function logFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  // Порядок: сутки по возрастанию, внутри суток основной файл, затем части .1, .2 …
  const key = (f: string): [string, number] => {
    const m = /^app-(\d{4}-\d{2}-\d{2})(?:\.(\d+))?\.log$/.exec(f);
    return [m?.[1] ?? '', Number(m?.[2] ?? 0)];
  };
  return readdirSync(dir)
    .filter((f) => key(f)[0] !== '')
    .sort((a, b) => {
      const [da, pa] = key(a);
      const [db, pb] = key(b);
      return da === db ? pa - pb : da < db ? -1 : 1;
    })
    .map((f) => join(dir, f));
}

export function selectLines(lines: Iterable<string>, o: ViewerOptions): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const entry = parseLine(line);
    if (entry && matches(entry, line, o)) out.push(o.raw ? line.trim() : formatEntry(entry, o.color));
  }
  return out.slice(-o.tail);
}

function main(): void {
  let opts: ViewerOptions;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${(err as Error).message}\n\n${HELP}`);
    process.exit(2);
  }
  if (opts.help) {
    process.stdout.write(HELP);
    return;
  }
  let text: string;
  if (opts.stdin) {
    text = readFileSync(0, 'utf8');
  } else {
    const files = opts.file ? [opts.file] : logFiles(opts.dir);
    if (files.length === 0) {
      process.stderr.write(`Файлы логов не найдены в ${opts.dir}. Если логи пишутся только в Docker, используйте: docker compose logs app\n`);
      process.exit(1);
    }
    text = files.map((f) => readFileSync(f, 'utf8')).join('');
  }
  const result = selectLines(text.split('\n'), opts);
  process.stdout.write(result.length ? `${result.join('\n')}\n` : 'Записей не найдено.\n');
}

if (require.main === module) main();
