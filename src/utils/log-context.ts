import { AsyncLocalStorage } from 'node:async_hooks';

/** Поля, которые автоматически попадают в каждую строку лога внутри обработки одного события. */
export interface LogContext {
  eventId?: string;
  updateType?: string;
  input?: 'start' | 'text' | 'command' | 'callback';
  action?: string;
  userId?: number;
  role?: string;
}

const storage = new AsyncLocalStorage<LogContext>();

export const runWithLogContext = <T>(context: LogContext, fn: () => T): T => storage.run({ ...context }, fn);

export const getLogContext = (): LogContext | undefined => storage.getStore();

/** Дополняет контекст текущего события (например, после определения пользователя). */
export function addLogContext(patch: LogContext): void {
  const store = storage.getStore();
  if (store) Object.assign(store, patch);
}
