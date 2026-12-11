import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import PgBoss from 'pg-boss';

export const EXAMPLE_PING_QUEUE = 'example.ping';

/**
 * Wraps pg-boss, our PostgreSQL-backed job queue (CLAUDE.md: "no Redis").
 * The queue lives in the same database as the app, so no extra component is
 * needed on a customer's private deployment. Rule 40-architecture.md §4.6:
 * never call an external system (ETA, banks) inside a DB transaction — the
 * worker does it here, after the triggering transaction has committed.
 */
@Injectable()
export class BossService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BossService.name);
  private boss: PgBoss | undefined;

  async onModuleInit(): Promise<void> {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      this.logger.warn('DATABASE_URL not set; pg-boss will not start (fine for unit tests).');
      return;
    }
    this.boss = new PgBoss(connectionString);
    await this.boss.start();
    await this.boss.work(EXAMPLE_PING_QUEUE, async (jobs) => {
      for (const job of jobs) {
        this.logger.log(`example.ping received: ${JSON.stringify(job.data)}`);
      }
    });
    this.logger.log('pg-boss started and listening for jobs.');
  }

  async onModuleDestroy(): Promise<void> {
    await this.boss?.stop();
  }

  async publishPing(message: string): Promise<string | null> {
    if (!this.boss) throw new Error('pg-boss is not started');
    return this.boss.send(EXAMPLE_PING_QUEUE, { message });
  }
}
