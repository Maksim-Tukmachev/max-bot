import { appendFileSync, existsSync, mkdirSync, openSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { createWriteStream, type WriteStream } from 'node:fs';
import { join } from 'node:path';
import { REPORT_TZ } from '../config/timezone';
import { addDays, localDay } from './dates';

export interface RotatingFileOptions {
  dir: string;
  prefix?: string;
  /** Сколько суток хранить файлы. */
  retentionDays: number;
  /** Максимальный размер одного файла; при превышении начинается следующая часть за те же сутки. */
  maxBytes?: number;
  now?: () => Date;
  timeZone?: string;
  /** Вызывается один раз, если запись в файл стала невозможной (логирование в файл отключается, приложение продолжает работать). */
  onError?: (err: unknown) => void;
}

const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;

/** Файлы `app-ГГГГ-ММ-ДД.log` (при переполнении `app-ГГГГ-ММ-ДД.1.log`), суточная ротация, удаление старых. Без зависимостей. */
export class RotatingFileStream {
  private readonly prefix: string;
  private readonly maxBytes: number;
  private readonly now: () => Date;
  private readonly tz: string;
  private stream: WriteStream | null = null;
  private currentDay = '';
  private bytes = 0;
  private part = 0;
  private disabled = false;

  constructor(private readonly opts: RotatingFileOptions) {
    this.prefix = opts.prefix ?? 'app';
    this.maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
    this.now = opts.now ?? (() => new Date());
    this.tz = opts.timeZone ?? REPORT_TZ;
    mkdirSync(opts.dir, { recursive: true });
    appendFileSync(join(opts.dir, `.write-test`), ''); // бросает, если каталог недоступен для записи
    unlinkSync(join(opts.dir, `.write-test`));
    this.cleanup();
  }

  get isDisabled(): boolean {
    return this.disabled;
  }

  private path(day: string, part: number): string {
    return join(this.opts.dir, `${this.prefix}-${day}${part > 0 ? `.${part}` : ''}.log`);
  }

  private open(day: string, nextPart: boolean): void {
    this.stream?.end();
    // Переполнение в рамках процесса: следующая часть; после перезапуска: первая не заполненная часть суток.
    let part = nextPart && day === this.currentDay ? this.part + 1 : 0;
    while (existsSync(this.path(day, part)) && statSync(this.path(day, part)).size >= this.maxBytes) part++;
    const file = this.path(day, part);
    this.bytes = existsSync(file) ? statSync(file).size : 0;
    this.currentDay = day;
    this.part = part;
    // Файл создаётся синхронно, поэтому он сразу виден для ротации и очистки.
    this.stream = createWriteStream(file, { fd: openSync(file, 'a', 0o640) });
    this.stream.on('error', (err) => this.fail(err));
  }

  private fail(err: unknown): void {
    if (this.disabled) return;
    this.disabled = true;
    this.stream = null;
    this.opts.onError?.(err);
  }

  /** Совместим с pino.multistream: принимает готовую строку лога. */
  write(line: string): void {
    if (this.disabled) return;
    try {
      const day = localDay(this.now(), this.tz);
      if (!this.stream || day !== this.currentDay || this.bytes >= this.maxBytes) {
        const dayChanged = day !== this.currentDay;
        this.open(day, !dayChanged && this.bytes >= this.maxBytes);
        if (dayChanged) this.cleanup();
      }
      this.bytes += Buffer.byteLength(line);
      this.stream?.write(line);
    } catch (err) {
      this.fail(err);
    }
  }

  /** Удаляет файлы старше срока хранения (по дате в имени файла). */
  cleanup(): number {
    let removed = 0;
    try {
      const oldest = addDays(localDay(this.now(), this.tz), -this.opts.retentionDays);
      const re = new RegExp(`^${this.prefix}-(\\d{4}-\\d{2}-\\d{2})(?:\\.\\d+)?\\.log$`);
      for (const name of readdirSync(this.opts.dir)) {
        const day = re.exec(name)?.[1];
        if (day && day < oldest) {
          unlinkSync(join(this.opts.dir, name));
          removed++;
        }
      }
    } catch (err) {
      this.fail(err);
    }
    return removed;
  }

  end(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.stream) return resolve();
      this.stream.end(() => resolve());
      this.stream = null;
    });
  }
}
