import { BossService } from './boss.service';

describe('BossService (unit, no database)', () => {
  it('skips starting pg-boss when DATABASE_URL is unset, instead of crashing', async () => {
    const original = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;

    const service = new BossService();
    await expect(service.onModuleInit()).resolves.toBeUndefined();

    if (original) process.env.DATABASE_URL = original;
  });

  it('refuses to publish before pg-boss has started', async () => {
    const service = new BossService();
    await expect(service.publishPing('hello')).rejects.toThrow(/not started/);
  });
});
