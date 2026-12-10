import { OfferedDataSourcesController } from '../offered-data-sources.controller';

describe('OfferedDataSourcesController', () => {
  const service = { findOffered: jest.fn(), findForResearchers: jest.fn() };
  const controller = new OfferedDataSourcesController(service as never);

  it('lists the data sources researchers can choose on page 1', async () => {
    service.findOffered.mockResolvedValue([{ key: 'DIFE' }]);
    await expect(controller.getAll()).resolves.toEqual([{ key: 'DIFE' }]);
  });

  it('answers one data source by its key', async () => {
    service.findForResearchers.mockResolvedValue({ key: 'GEMTEX' });
    await expect(controller.getOne('gemtex')).resolves.toEqual({ key: 'GEMTEX' });
    expect(service.findForResearchers).toHaveBeenCalledWith('gemtex');
  });
});
