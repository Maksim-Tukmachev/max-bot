import pino, { type DestinationStream } from 'pino';
import { getLogContext } from './log-context';
import { serializeError } from './log-serializers';
import { RotatingFileStream } from './rotating-file-stream';

export interface LoggerOptions {
  level?: string;
  /** Каталог для файловых логов; пусто — только stdout. */
  dir?: string;
  retentionDays?: number;
  /** Подмена вывода (тесты). */
  destination?: DestinationStream;
}

const REDACT_PATHS = [
  '*.token',
  '*.secret',
  '*.password',
  '*.authorization',
  'token',
  'secret',
  'password',
  'authorization',
  'databaseUrl',
  'req.headers.authorization',
  'req.headers["x-max-bot-api-secret"]',
];

export interface LoggerBundle {
  logger: pino.Logger;
  /** Закрывает файловый поток (при остановке приложения). */
  close: () => Promise<void>;
}

export function createLoggerBundle(opts: LoggerOptions = {}): LoggerBundle {
  const warnings: string[] = [];
  let file: RotatingFileStream | null = null;
  const streams: { stream: DestinationStream; level?: string }[] = [{ stream: opts.destination ?? process.stdout }];

  if (opts.dir && !opts.destination) {
    try {
      file = new RotatingFileStream({
        dir: opts.dir,
        retentionDays: opts.retentionDays ?? 30,
        onError: (err) => process.stderr.write(`${JSON.stringify({ level: 'error', event: 'log.file_disabled', ...serializeError(err) })}\n`),
      });
      streams.push({ stream: file as unknown as DestinationStream });
    } catch (err) {
      warnings.push(`Файловые логи отключены: каталог ${opts.dir} недоступен для записи (${(err as { code?: string }).code ?? 'ошибка'}). Логи пишутся только в stdout.`);
    }
  }

  const logger = pino(
    {
      level: opts.level ?? 'info',
      base: { app: 'max-helpdesk' },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      // Контекст текущего события (eventId, userId, роль…) добавляется ко всем строкам автоматически.
      mixin: () => ({ ...getLogContext() }),
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      serializers: { err: serializeError },
    },
    pino.multistream(streams),
  );
  for (const w of warnings) logger.warn({ event: 'log.file_disabled' }, w);

  return { logger, close: async () => void (await file?.end()) };
}

const retention = Number(process.env.LOG_RETENTION_DAYS);
const bundle = createLoggerBundle({
  level: process.env.LOG_LEVEL ?? 'info',
  dir: process.env.LOG_DIR?.trim() || undefined,
  retentionDays: Number.isInteger(retention) && retention > 0 ? retention : 30,
});

export const logger = bundle.logger;
export const closeLogger = bundle.close;
export type Logger = pino.Logger;
