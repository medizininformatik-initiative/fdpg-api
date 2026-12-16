import { ConfigService } from '@nestjs/config';
import { Nfdi4HealthService } from '../service/nfdi4health.service';
import { Nfdi4HealthClient } from '../client/nfdi4health.client';

describe('Nfdi4HealthService', () => {
  const post = jest.fn();
  const client = { client: { post } } as unknown as Nfdi4HealthClient;
  const configWith = (value: string | undefined) =>
    ({
      get: jest.fn((key: string) => (key === 'NFDI4HEALTH_REQUEST_LINK_PREFIXES' ? value : undefined)),
    }) as any as ConfigService;

  beforeEach(() => {
    post.mockReset();
    post.mockResolvedValue({ data: { content: [], totalElements: 0 } });
  });

  const sentQuery = () => post.mock.calls[0][1].q;

  it('queries the address from before FDPG-26 when the variable is not set', async () => {
    await new Nfdi4HealthService(client, configWith(undefined)).getAll();

    expect(post).toHaveBeenCalledWith('/api/resources/', {
      q: 'resource.design.dataSharingPlan.requestData:(https\\:\\/\\/antrag.forschen-fuer-gesundheit.de\\/*)',
      perPage: 50,
      showFacets: true,
      sortField: 'relevance',
      sortOrder: 'asc',
      start: 0,
    });
  });

  it('queries one configured address', async () => {
    await new Nfdi4HealthService(client, configWith('https://portal.example.org/apply/')).getAll();

    expect(sentQuery()).toBe(
      'resource.design.dataSharingPlan.requestData:(https\\:\\/\\/portal.example.org\\/apply\\/*)',
    );
  });

  it('queries several configured addresses', async () => {
    await new Nfdi4HealthService(
      client,
      configWith('https://antrag.forschen-fuer-gesundheit.de/,https://portal.example.org/'),
    ).getAll();

    expect(sentQuery()).toBe(
      'resource.design.dataSharingPlan.requestData:(' +
        'https\\:\\/\\/antrag.forschen-fuer-gesundheit.de\\/* OR https\\:\\/\\/portal.example.org\\/*)',
    );
  });

  it('refuses to be created with a bad value, so the API does not start', () => {
    expect(() => new Nfdi4HealthService(client, configWith('https://portal.example.org/,'))).toThrow(
      /Invalid value for NFDI4HEALTH_REQUEST_LINK_PREFIXES: .* entry 2 to hold an address/,
    );
  });
});
