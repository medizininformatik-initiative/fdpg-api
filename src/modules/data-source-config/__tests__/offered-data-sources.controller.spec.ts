import { OfferedDataSourcesController } from '../offered-data-sources.controller';

describe('OfferedDataSourcesController', () => {
  const service = { findOffered: jest.fn(), findForResearchers: jest.fn() };
  const controller = new OfferedDataSourcesController(service as never);

  it('lists the data sources researchers can choose on page 1', async () => {
    service.findOffered.mockResolvedValue([{ key: 'DIFE' }]);
    await expect(controller.getAll({})).resolves.toEqual([{ key: 'DIFE' }]);
    expect(service.findOffered).toHaveBeenCalledWith({});
  });

  it('passes the search and "titles only" on (FDPG-27)', async () => {
    service.findOffered.mockResolvedValue([]);
    const query = { search: 'nutrition', titlesOnly: true };
    await expect(controller.getAll(query)).resolves.toEqual([]);
    expect(service.findOffered).toHaveBeenCalledWith(query);
  });

  it('answers one data source by its key', async () => {
    service.findForResearchers.mockResolvedValue({ key: 'GEMTEX' });
    await expect(controller.getOne('gemtex')).resolves.toEqual({ key: 'GEMTEX' });
    expect(service.findForResearchers).toHaveBeenCalledWith('gemtex');
  });
});
