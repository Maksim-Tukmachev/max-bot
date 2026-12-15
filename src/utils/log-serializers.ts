/**
 * Безопасная сериализация ошибок. Сообщения Prisma содержат фрагмент запроса вместе со значениями
 * (в том числе текстом заявки), поэтому текст сообщения и стек очищаются: остаются тип, код и кадры стека.
 */
const CREDENTIALS_IN_URL = /\b([a-z][a-z0-9+.-]*):\/\/[^\s/@:]+(?::[^\s/@]*)?@/gi;
const MAX_MESSAGE = 300;

export function scrub(text: string): string {
  return text.replace(CREDENTIALS_IN_URL, '$1://***@');
}

interface ErrorLike {
  name?: unknown;
  message?: unknown;
  stack?: unknown;
  code?: unknown;
  errorCode?: unknown;
  clientVersion?: unknown;
  meta?: unknown;
}

const isPrisma = (name: string): boolean => name.startsWith('PrismaClient');

function safeMessage(name: string, e: ErrorLike): string {
  if (isPrisma(name)) {
    const code = typeof e.code === 'string' ? e.code : typeof e.errorCode === 'string' ? e.errorCode : undefined;
    return code ? `${name} (${code})` : name;
  }
  const message = typeof e.message === 'string' ? e.message : String(e.message ?? '');
  return scrub(message.length > MAX_MESSAGE ? `${message.slice(0, MAX_MESSAGE)}…` : message);
}

export interface SerializedError {
  type: string;
  message: string;
  code?: string;
  target?: unknown;
  stack?: string;
}

export function serializeError(err: unknown): SerializedError | { message: string } {
  if (typeof err !== 'object' || err === null) return { message: scrub(String(err)).slice(0, MAX_MESSAGE) };
  const e = err as ErrorLike;
  const type = typeof e.name === 'string' && e.name ? e.name : 'Error';
  const message = safeMessage(type, e);
  const frames = typeof e.stack === 'string' ? e.stack.split('\n').filter((l) => /^\s+at\s/.test(l)) : [];
  const out: SerializedError = { type, message, stack: [`${type}: ${message}`, ...frames.slice(0, 15)].join('\n') };
  if (typeof e.code === 'string') out.code = e.code;
  if (isPrisma(type) && typeof e.meta === 'object' && e.meta !== null && 'target' in e.meta) {
    out.target = (e.meta as { target?: unknown }).target; // имена полей, без значений
  }
  return out;
}
