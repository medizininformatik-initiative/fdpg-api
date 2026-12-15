import { BadRequestException, PipeTransform } from '@nestjs/common';
import { PIPES_METADATA } from '@nestjs/common/constants';
import { OfferedDataSourceQueryDto } from '../dto/data-source-config.dto';
import { OfferedDataSourcesController } from '../offered-data-sources.controller';

/**
 * The query of `GET /offered-data-sources` through the pipe the controller itself declares (FDPG-27), so this spec
 * fails if the route loses its validation.
 */
describe('OfferedDataSourceQueryDto', () => {
  const pipes: PipeTransform[] =
    Reflect.getMetadata(PIPES_METADATA, OfferedDataSourcesController.prototype.getAll) ?? [];
  const parse = async (query: Record<string, unknown>) => {
    let value: unknown = query;
    for (const pipe of pipes) {
      value = await pipe.transform(value, { type: 'query', metatype: OfferedDataSourceQueryDto });
    }
    return value;
  };

  it('declares a validation pipe on the route', () => {
    expect(pipes.length).toBeGreaterThan(0);
  });

  it('accepts an empty query', async () => {
    await expect(parse({})).resolves.toEqual({});
  });

  it('reads the search and "titles only"', async () => {
    await expect(parse({ search: 'nutrition', titlesOnly: 'true' })).resolves.toEqual({
      search: 'nutrition',
      titlesOnly: true,
    });
    await expect(parse({ titlesOnly: 'false' })).resolves.toEqual({ titlesOnly: false });
  });

  it('passes regular-expression syntax through as text', async () => {
    await expect(parse({ search: '.*$where[a-z]+(' })).resolves.toEqual({ search: '.*$where[a-z]+(' });
  });

  it('refuses a search longer than 200 characters', async () => {
    await expect(parse({ search: 'a'.repeat(200) })).resolves.toEqual({ search: 'a'.repeat(200) });
    await expect(parse({ search: 'a'.repeat(201) })).rejects.toThrow(BadRequestException);
  });

  it('refuses an object where text is expected, so no query operator gets in', async () => {
    await expect(parse({ search: { $regex: '.*' } })).rejects.toThrow(BadRequestException);
    await expect(parse({ search: ['a', 'b'] })).rejects.toThrow(BadRequestException);
  });

  it('refuses a "titles only" that is not true or false, and unknown parameters, the data holder included', async () => {
    await expect(parse({ dataHolderId: '65a000000000000000000001' })).rejects.toThrow(BadRequestException);
    await expect(parse({ titlesOnly: 'yes' })).rejects.toThrow(BadRequestException);
    await expect(parse({ q: 'nutrition' })).rejects.toThrow(BadRequestException);
  });
});
