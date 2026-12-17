import { Bot } from '@maxhub/max-bot-api';
import { buildApp } from './app';
import { MaxMode, SHUTDOWN_TIMEOUT_MS, WEBHOOK_PATH } from './config/constants';
import { loadEnv } from './config/env';
import { REPORT_TZ } from './config/timezone';
import { buildContainer, wireBot } from './container';
import { MaxMessenger } from './bot/max-messenger';
import { closeLogger, logger } from './utils/logger';
import { createPrisma } from './utils/prisma';

async function main(): Promise<void> {
  const env = loadEnv();
  logger.info(
    { event: 'app.starting', node: process.version, pid: process.pid, mode: env.MAX_MODE, logLevel: env.LOG_LEVEL, logDir: env.LOG_DIR ?? null, timezone: REPORT_TZ },
    'application starting',
  );
  const prisma = createPrisma();
  await prisma.$connect();

  const bot = new Bot(env.MAX_BOT_TOKEN);
  const messenger = new MaxMessenger(bot.api, logger);
  const container = buildContainer(prisma, messenger, logger);
  wireBot(bot, container, logger);
  bot.catch((err) => logger.error({ err }, 'bot middleware error'));

  if (env.SUPERADMIN_MAX_USER_ID) {
    const su = await container.users.ensureSuperadmin(BigInt(env.SUPERADMIN_MAX_USER_ID));
    logger.info({ event: 'superadmin.ready', userId: su.id }, 'superadmin ensured');
  } else {
    logger.warn('SUPERADMIN_MAX_USER_ID не задан: superadmin не назначен');
  }

  const webhookCallback =
    env.MAX_MODE === MaxMode.Webhook
      ? await bot.createWebhook({
          domain: env.MAX_WEBHOOK_DOMAIN ?? '',
          path: WEBHOOK_PATH,
          secret: env.MAX_WEBHOOK_SECRET,
          allowedUpdates: ['bot_started', 'message_created', 'message_callback'],
        })
      : undefined;

  const app = await buildApp({ prisma, log: logger, webhookCallback });
  await app.listen({ host: env.HTTP_HOST, port: env.PORT });
  logger.info({ event: 'http.started', host: env.HTTP_HOST, port: env.PORT, mode: env.MAX_MODE }, 'http server started');

  let shuttingDown = false;

  if (env.MAX_MODE === MaxMode.Polling) {
    // Временный сетевой сбой не должен навсегда «гасить» бота.
    void (async () => {
      let attempt = 0;
      while (!shuttingDown) {
        try {
          await bot.start({ mode: 'polling', options: { allowedUpdates: ['bot_started', 'message_created', 'message_callback'] } });
          attempt = 0;
          if (!shuttingDown) throw new Error('polling stopped unexpectedly');
        } catch (err) {
          if (shuttingDown) break;
          attempt += 1;
          const retryMs = Math.min(30_000, 2_000 * attempt);
          logger.error({ event: 'polling.failed', err, attempt, retryMs }, 'polling failed; retry scheduled');
          bot.stopPolling();
          await new Promise((resolve) => setTimeout(resolve, retryMs));
        }
      }
    })();
  }

  const maintenance = setInterval(() => {
    container.limiter.prune();
    container.dedupe.cleanup().catch((err: unknown) => logger.error({ err }, 'webhook cleanup failed'));
  }, 3_600_000);

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ event: 'app.shutdown', signal }, 'shutdown started');
    const force = setTimeout(() => {
      logger.error('shutdown timeout, forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    force.unref();
    try {
      clearInterval(maintenance);
      bot.stopPolling();
      await app.close(); // перестаёт принимать новые запросы и ждёт активные
      await prisma.$disconnect();
      logger.info({ event: 'app.stopped' }, 'shutdown complete');
      await closeLogger();
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'shutdown failed');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

// Необработанные сбои фиксируем структурированно и завершаем процесс: Docker перезапустит контейнер.
process.on('unhandledRejection', (reason) => {
  logger.fatal({ event: 'process.unhandled_rejection', err: reason }, 'unhandled promise rejection');
  setTimeout(() => process.exit(1), 200).unref();
});
process.on('uncaughtException', (err) => {
  logger.fatal({ event: 'process.uncaught_exception', err }, 'uncaught exception');
  setTimeout(() => process.exit(1), 200).unref();
});

main().catch((err: unknown) => {
  logger.fatal({ event: 'app.startup_failed', err }, 'fatal startup error');
  setTimeout(() => process.exit(1), 200).unref();
});
