import { SampleAService } from './sample-a.service';
import type { SampleBService } from '../sample-b';

jest.mock('../../db/client', () => ({
  getDb: jest.fn(),
  withTransaction: jest.fn(),
}));

describe('SampleAService (unit, no database)', () => {
  it('calls sample-b through its public service, never its table', async () => {
    const insertedRow = { id: 1, name: 'widget-1' };
    const { getDb } = jest.requireMock('../../db/client');
    getDb.mockReturnValue({
      insert: () => ({
        values: () => ({
          returning: () => Promise.resolve([insertedRow]),
        }),
      }),
    });

    const fakeSampleB = {
      getWidgetLabel: jest.fn().mockResolvedValue('widget-1'),
    } as unknown as SampleBService;

    const service = new SampleAService(fakeSampleB);
    const result = await service.createItemWithWidgetLabel(42);

    expect(fakeSampleB.getWidgetLabel).toHaveBeenCalledWith(42);
    expect(result).toEqual(insertedRow);
  });
});
