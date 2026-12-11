import { currentDb, runInTransaction } from './context';

jest.mock('./client', () => ({
  getDb: jest.fn(),
}));

function makeFakeDb() {
  const tx = { marker: 'tx' };
  const transactionMock = jest.fn(async (fn: (tx: unknown) => unknown) => fn(tx));
  const pool = { marker: 'pool', transaction: transactionMock };
  return { pool, tx, transactionMock };
}

describe('transaction context (AsyncLocalStorage)', () => {
  beforeEach(() => {
    jest.requireMock('./client').getDb.mockReset();
  });

  it('currentDb() returns the pool when no transaction is open', () => {
    const { pool } = makeFakeDb();
    jest.requireMock('./client').getDb.mockReturnValue(pool);

    expect(currentDb()).toBe(pool);
  });

  it('inside runInTransaction, currentDb() returns the transaction; outside, the pool again', async () => {
    const { pool, tx, transactionMock } = makeFakeDb();
    jest.requireMock('./client').getDb.mockReturnValue(pool);

    let seenInsideFn: unknown;
    await runInTransaction(async () => {
      seenInsideFn = currentDb();
    });

    expect(transactionMock).toHaveBeenCalledTimes(1);
    expect(seenInsideFn).toBe(tx);
    expect(currentDb()).toBe(pool);
  });

  it('a nested runInTransaction call joins the existing transaction instead of opening a second one', async () => {
    const { pool, tx, transactionMock } = makeFakeDb();
    jest.requireMock('./client').getDb.mockReturnValue(pool);

    await runInTransaction(async () => {
      await runInTransaction(async () => {
        expect(currentDb()).toBe(tx);
      });
    });

    expect(transactionMock).toHaveBeenCalledTimes(1);
  });

  it('propagates the transaction across an awaited call chain (simulating a cross-module call)', async () => {
    const { pool, tx } = makeFakeDb();
    jest.requireMock('./client').getDb.mockReturnValue(pool);

    async function moduleBInsert() {
      // Simulates module B's service reading the active db without being
      // passed anything explicitly.
      return currentDb();
    }

    let seenByModuleB: unknown;
    await runInTransaction(async () => {
      seenByModuleB = await moduleBInsert();
    });

    expect(seenByModuleB).toBe(tx);
  });
});
