import type { Bot, Context } from '@maxhub/max-bot-api';
import type { User } from '@prisma/client';
import { AuditAction, AuditEntity } from '../domain/enums';
import { MSG } from '../messages/common.messages';
import type { UserRateLimiter } from '../middleware/user-rate-limit';
import type { AuditService } from '../services/audit.service';
import type { UserService } from '../services/user.service';
import type { WebhookDedupeService } from '../services/webhook-dedupe.service';
import type { FileRef, PhotoRef } from '../security/input';
import { LIMITS } from '../config/constants';
import type { Screen } from '../types/messenger';
import { addLogContext, runWithLogContext } from '../utils/log-context';
import type { Logger } from '../utils/logger';
import { screenAttachments } from './max-messenger';
import type { UpdateRouter, Incoming } from './update-router';
import type { Responder } from './types';

type MaxUser = { user_id: number; first_name?: string; last_name?: string; name?: string; is_bot?: boolean };

const displayNameOf = (u: MaxUser): string =>
  [u.first_name, u.last_name].filter(Boolean).join(' ') || u.name || `user ${u.user_id}`;

export interface BotDeps {
  router: UpdateRouter;
  users: UserService;
  dedupe: WebhookDedupeService;
  audit: AuditService;
  limiter: UserRateLimiter;
  log: Logger;
}

function buildResponder(ctx: Context, isCallback: boolean): Responder {
  let answered = false;
  const extraOf = (screen: Screen) => {
    const attachments = screenAttachments(screen);
    return attachments.length > 0 ? { attachments } : {};
  };
  return {
    async show(screen) {
      if (isCallback && !answered) {
        answered = true;
        try {
          await ctx.answerOnCallback({ message: { text: screen.text, ...extraOf(screen) } });
          return;
        } catch {
          // сообщение могло устареть — отправляем новым
        }
      }
      await ctx.reply(screen.text, extraOf(screen));
    },
    async notify(text) {
      if (isCallback && !answered) {
        answered = true;
        try {
          await ctx.answerOnCallback({ notification: text });
          return;
        } catch {
          /* fallthrough */
        }
      }
      await ctx.reply(text);
    },
  };
}

export type UpdateOutcome = 'ok' | 'app_error' | 'error' | 'duplicate' | 'rate_limited' | 'inactive' | 'myid';
const SLOW_UPDATE_MS = 3000;

/** Подключает единый middleware: дедупликация → rate limit → пользователь → роутер. Каждое событие логируется с контекстом. */
export function registerBot(bot: Bot, deps: BotDeps): void {
  const { router, users, dedupe, audit, limiter, log } = deps;

  bot.use(async (ctx) => {
    const update = ctx.update;
    let eventId: string;
    let maxUser: MaxUser | null | undefined;
    let build: ((user: User) => Incoming) | null = null;
    let isCallback = false;
    let myIdText = false;

    switch (update.update_type) {
      case 'bot_started':
        eventId = `start:${update.user.user_id}:${update.timestamp}`;
        maxUser = update.user;
        build = (user) => ({ kind: 'start', user });
        break;
      case 'message_created': {
        const msg = update.message;
        if (msg.recipient.chat_type !== 'dialog') return; // работаем только в личных диалогах
        eventId = `msg:${msg.body.mid}`;
        maxUser = msg.sender;
        const text = msg.body.text?.trim() ?? '';
        const attachments = msg.body.attachments ?? [];
        const images: PhotoRef[] = attachments.flatMap((a) =>
          a.type === 'image' ? [{ token: a.payload.token, photoId: a.payload.photo_id }] : [],
        );
        const files: FileRef[] = attachments.flatMap((a) =>
          a.type === 'file' && a.size <= LIMITS.MAX_FILE_SIZE_BYTES
            ? [{ token: a.payload.token, fileName: a.filename, fileSize: a.size }]
            : [],
        );
        const hasOtherMedia = attachments.some((a) => !['image', 'file', 'inline_keyboard'].includes(a.type))
          || attachments.some((a) => a.type === 'file' && a.size > LIMITS.MAX_FILE_SIZE_BYTES);
        if (!text && images.length === 0 && files.length === 0 && !hasOtherMedia) return;
        myIdText = text.toLowerCase() === '/myid';
        build = (user) => ({ kind: 'text', user, text, images, files, hasOtherMedia });
        break;
      }
      case 'message_callback':
        eventId = `cb:${update.callback.callback_id}`;
        maxUser = update.callback.user;
        isCallback = true;
        build = (user) => ({ kind: 'callback', user, payload: update.callback.payload });
        break;
      default:
        return; // остальные типы событий не используются
    }

    if (!maxUser || maxUser.is_bot) return;
    const maxUserId = maxUser.user_id;
    const updateType = update.update_type;

    // Весь дальнейший код (сервисы, репозитории, отправка) логирует с eventId/userId/ролью автоматически.
    await runWithLogContext({ eventId, updateType }, async () => {
      const started = Date.now();
      let outcome: UpdateOutcome = 'ok';
      try {
        if (!(await dedupe.claim(eventId))) {
          outcome = 'duplicate';
          return;
        }
        const responder = buildResponder(ctx, isCallback);

        if (myIdText) {
          outcome = 'myid';
          await ctx.reply(MSG.myId(maxUserId, ctx.chatId ?? undefined));
          return;
        }
        if (!limiter.allow(String(maxUserId))) {
          outcome = 'rate_limited';
          log.warn({ event: 'update.rate_limited', maxUserId }, 'rate limit exceeded');
          await responder.notify(MSG.tooManyRequests);
          return;
        }

        const user = await users.touch(BigInt(maxUserId), displayNameOf(maxUser));
        addLogContext({ userId: user.id, role: user.role });
        if (!user.isActive) {
          outcome = 'inactive';
          log.warn({ event: 'access.denied', reason: 'inactive' }, 'inactive user denied');
          await audit.recordStandalone({
            actorId: user.id,
            action: AuditAction.AccessDenied,
            entityType: AuditEntity.User,
            entityId: user.id,
            metadata: { reason: 'inactive' },
          });
          await responder.notify(MSG.accessDisabled);
          return;
        }

        const result = await router.handle(build(user), responder);
        outcome = result.outcome;
        if (result.deleteSourceMessage && update.update_type === 'message_created') {
          await ctx.deleteMessage(update.message.body.mid).catch(() => undefined);
        }
      } catch (err) {
        outcome = 'error';
        // Обработка не дошла до результата — снимаем отметку, чтобы повторная доставка сработала.
        await dedupe.release(eventId).catch(() => undefined);
        log.error({ event: 'update.failed', err }, 'update processing failed');
      } finally {
        const durationMs = Date.now() - started;
        const level = outcome === 'error' ? 'error' : outcome === 'ok' || outcome === 'myid' || outcome === 'duplicate' ? 'info' : 'warn';
        log[level]({ event: 'update.processed', outcome, durationMs }, `${updateType} ${outcome}`);
        if (durationMs > SLOW_UPDATE_MS) log.warn({ event: 'update.slow', durationMs }, 'slow update');
      }
    });
  });
}
