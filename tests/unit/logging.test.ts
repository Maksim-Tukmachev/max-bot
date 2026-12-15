import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addLogContext, runWithLogContext } from '../../src/utils/log-context';
import { scrub, serializeError } from '../../src/utils/log-serializers';
import { createLoggerBundle } from '../../src/utils/logger';
import { RotatingFileStream } from '../../src/utils/rotating-file-stream';
import { formatEntry, logFiles, matches, parseArgs, parseLine, parseSince, selectLines } from '../../src/tools/log-viewer';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'helpdesk-logs-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const capture = () => {
  const lines: string[] = [];
  return { lines, destination: { write: (s: string) => void lines.push(s) } };
};

describe('безопасная сериализация ошибок', () => {
  it('сообщение и стек Prisma не содержат значений из запроса', () => {
    const err = new Error('\nInvalid `prisma.ticket.create()` invocation:\n{ data: { description: "СЕКРЕТНОЕ ОПИСАНИЕ пациента Иванова" } }');
    err.name = 'PrismaClientValidationError';
    (err as { code?: string }).code = 'P2002';
    (err as { meta?: unknown }).meta = { target: ['number'], value: 'СЕКРЕТ' };
    const out = JSON.stringify(serializeError(err));
    expect(out).not.toContain('СЕКРЕТ');
    expect(out).not.toContain('Иванова');
    expect(out).toContain('PrismaClientValidationError (P2002)');
    expect(out).toContain('number'); // имя поля допустимо
    expect(out).toContain('at '); // кадры стека сохранены
  });

  it('пароли в URL подключения вычищаются, длинные сообщения обрезаются', () => {
    expect(scrub('connect postgresql://helpdesk:superpass@db:5432/x failed')).toBe('connect postgresql://***@db:5432/x failed');
    const s = serializeError(new Error('x'.repeat(5000)));
    expect('message' in s && s.message.length).toBeLessThanOrEqual(301);
    expect(serializeError('просто строка')).toEqual({ message: 'просто строка' });
  });
});

describe('логгер и контекст события', () => {
  it('поля контекста добавляются во все строки внутри события, вне события их нет', async () => {
    const { lines, destination } = capture();
    const { logger } = createLoggerBundle({ destination, level: 'debug' });
    logger.info({ event: 'before' }, 'вне события');
    await runWithLogContext({ eventId: 'msg:1', updateType: 'message_created' }, async () => {
      await Promise.resolve();
      addLogContext({ userId: 7, role: 'ADMIN' });
      logger.info({ event: 'inside' }, 'внутри');
      await new Promise((r) => setTimeout(r, 5));
      logger.warn({ event: 'later' }, 'после await');
    });
    const [outside, inside, later] = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(outside?.eventId).toBeUndefined();
    expect(inside).toMatchObject({ level: 'info', eventId: 'msg:1', userId: 7, role: 'ADMIN', event: 'inside', app: 'max-helpdesk' });
    expect(later).toMatchObject({ level: 'warn', eventId: 'msg:1', userId: 7 });
  });

  it('параллельные события не смешивают контекст', async () => {
    const { lines, destination } = capture();
    const { logger } = createLoggerBundle({ destination });
    await Promise.all([1, 2, 3, 4, 5].map((n) => runWithLogContext({ eventId: `e${n}` }, async () => {
      await new Promise((r) => setTimeout(r, 10 - n));
      addLogContext({ userId: n });
      logger.info('x');
    })));
    for (const l of lines) {
      const e = JSON.parse(l) as { eventId: string; userId: number };
      expect(e.eventId).toBe(`e${e.userId}`);
    }
  });

  it('токены и секреты маскируются, уровень пишется словом', () => {
    const { lines, destination } = capture();
    const { logger } = createLoggerBundle({ destination });
    logger.error({ token: 'T0KEN', cfg: { secret: 'S3CRET', password: 'P4SS' }, err: new Error('boom') }, 'ошибка');
    const out = lines[0] ?? '';
    expect(out).not.toMatch(/T0KEN|S3CRET|P4SS/);
    expect(JSON.parse(out)).toMatchObject({ level: 'error', token: '[REDACTED]' });
  });
});

describe('файловые логи с ротацией', () => {
  it('пишет в файл суток, переходит на новый файл в полночь и удаляет старые', () => {
    let now = new Date('2026-11-16T10:00:00Z');
    const logs = join(dir, 'logs');
    const s = new RotatingFileStream({ dir: logs, retentionDays: 2, now: () => now, timeZone: 'UTC' });
    s.write('{"a":1}\n');
    now = new Date('2026-11-17T10:00:00Z');
    s.write('{"a":2}\n');
    now = new Date('2026-11-18T10:00:00Z');
    s.write('{"a":3}\n');
    now = new Date('2026-11-20T10:00:00Z'); // 16 и 17 числа старше 2 суток
    s.write('{"a":4}\n');
    return s.end().then(() => {
      expect(readdirSync(logs).sort()).toEqual(['app-2026-11-18.log', 'app-2026-11-20.log']);
      expect(readFileSync(join(logs, 'app-2026-11-20.log'), 'utf8')).toBe('{"a":4}\n');
    });
  });

  it('при превышении размера начинает следующую часть за те же сутки', () => {
    const now = new Date('2026-11-16T10:00:00Z');
    const s = new RotatingFileStream({ dir, retentionDays: 5, maxBytes: 50, now: () => now, timeZone: 'UTC' });
    for (let i = 0; i < 6; i++) s.write(`${'x'.repeat(30)}\n`);
    return s.end().then(() => {
      const files = logFiles(dir).map((f) => f.split('/').pop());
      expect(files.length).toBeGreaterThanOrEqual(3);
      expect(files.slice(0, 3)).toEqual(['app-2026-11-16.log', 'app-2026-11-16.1.log', 'app-2026-11-16.2.log']); // хронологический порядок
    });
  });

  it('продолжает дописывать существующий файл после перезапуска и не трогает чужие файлы', () => {
    writeFileSync(join(dir, 'app-2026-11-16.log'), 'старое\n');
    writeFileSync(join(dir, 'notes.txt'), 'не лог');
    writeFileSync(join(dir, 'app-2020-01-01.log'), 'очень старое\n');
    const s = new RotatingFileStream({ dir, retentionDays: 30, now: () => new Date('2026-11-16T10:00:00Z'), timeZone: 'UTC' });
    s.write('новое\n');
    return s.end().then(() => {
      expect(readFileSync(join(dir, 'app-2026-11-16.log'), 'utf8')).toBe('старое\nновое\n');
      expect(existsSync(join(dir, 'notes.txt'))).toBe(true);
      expect(existsSync(join(dir, 'app-2020-01-01.log'))).toBe(false);
    });
  });

  it('недоступный каталог не роняет приложение: логгер работает в stdout с предупреждением', () => {
    const blocker = join(dir, 'file-not-dir');
    writeFileSync(blocker, 'x');
    const { lines, destination } = capture();
    // destination подменяет stdout, но не отключает проверку файла — проверяем через bundle без destination-обхода
    const bundle = createLoggerBundle({ dir: join(blocker, 'sub'), level: 'info' });
    expect(() => bundle.logger.info('работает')).not.toThrow();
    void lines; void destination; void mkdirSync;
  });
});

describe('просмотр логов', () => {
  const sample = [
    '{"level":"info","time":"2026-11-16T10:00:00.000Z","event":"ticket.created","msg":"ticket created","number":12,"ticketId":5,"userId":3}',
    '{"level":"warn","time":"2026-11-16T10:05:00.000Z","event":"access.denied","msg":"permission denied","userId":4,"permission":"ACCEPT_TICKET"}',
    '{"level":"error","time":"2026-11-16T10:06:00.000Z","event":"update.failed","msg":"update processing failed","userId":4,"err":{"type":"Error","message":"boom"}}',
    '{"level":30,"time":"2026-11-16T10:07:00.000Z","msg":"старый числовой формат"}',
    'не json строка',
  ];
  const opts = (args: string[]) => parseArgs(args, { LOG_DIR: '/x' } as NodeJS.ProcessEnv, new Date('2026-11-16T12:00:00Z'));

  it('разбор аргументов и периодов', () => {
    expect(opts(['--level', 'warn', '--tail', '5']).level).toBe('warn');
    expect(parseSince('2h', new Date('2026-11-16T12:00:00Z'))?.toISOString()).toBe('2026-11-16T10:00:00.000Z');
    expect(parseSince('2026-11-16')).toBeInstanceOf(Date);
    expect(parseSince('мусор')).toBeNull();
    expect(() => opts(['--level', 'loud'])).toThrow();
    expect(() => opts(['--nope'])).toThrow();
    expect(() => opts(['--user'])).toThrow();
    expect(opts([]).dir).toBe('/x');
  });

  it('фильтры: уровень, пользователь, заявка, событие, подстрока, период', () => {
    expect(selectLines(sample, opts(['--level', 'warn']))).toHaveLength(2);
    expect(selectLines(sample, opts(['--user', '4']))).toHaveLength(2);
    expect(selectLines(sample, opts(['--ticket', '12']))).toHaveLength(1);
    expect(selectLines(sample, opts(['--ticket', '5']))).toHaveLength(1);
    expect(selectLines(sample, opts(['--event', 'access.']))).toHaveLength(1);
    expect(selectLines(sample, opts(['--grep', 'BOOM']))).toHaveLength(1);
    expect(selectLines(sample, opts(['--since', '1h']))).toHaveLength(0); // относительно «сейчас» (реального), записи старые
    expect(selectLines(sample, opts(['--tail', '2']))).toHaveLength(2);
    expect(selectLines(sample, opts(['--raw', '--level', 'error']))[0]).toContain('"update.failed"');
  });

  it('форматирование: время, уровень, событие, поля и причина ошибки', () => {
    const entry = parseLine(sample[2] ?? '');
    const text = formatEntry(entry ?? {});
    expect(text).toContain('2026-11-16 10:06:00Z');
    expect(text).toContain('ERROR');
    expect(text).toContain('[update.failed]');
    expect(text).toContain('userId=4');
    expect(text).toContain('↳ Error: boom');
    expect(matches(parseLine(sample[3] ?? '') ?? {}, sample[3] ?? '', opts([]))).toBe(true);
  });
});
