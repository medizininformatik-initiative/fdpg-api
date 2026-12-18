import { instanceToPlain, plainToClass } from 'class-transformer';
import { OutputGroup } from 'src/shared/enums/output-group.enum';
import { ProposalUpdateDto } from '../proposal.dto';

describe('configuredDataSources on the proposal', () => {
  const body = {
    _id: '65a000000000000000000001',
    projectAbbreviation: 'GEM-1',
    selectedDataSources: [],
    configuredDataSources: [
      { key: 'GEMTEX', formVersion: 1, answers: { '0b7c3d3e-3d0f-4b8e-9a51-1d6f2b9f6c11': 'Adults' }, extra: 'x' },
    ],
  };

  it('keeps the answers when unknown properties are stripped', () => {
    const dto = plainToClass(ProposalUpdateDto, body, { excludeExtraneousValues: true });
    expect(dto.configuredDataSources).toEqual([
      { key: 'GEMTEX', formVersion: 1, answers: { '0b7c3d3e-3d0f-4b8e-9a51-1d6f2b9f6c11': 'Adults' } },
    ]);
  });

  it('stays absent when the body has none, as on every MII and DIfE application', () => {
    const { configuredDataSources, ...withoutPart } = body;
    expect(configuredDataSources).toBeDefined();
    const dto = plainToClass(ProposalUpdateDto, withoutPart, { excludeExtraneousValues: true });
    expect(dto.configuredDataSources).toBeUndefined();
  });

  it('drops a marked template a client tries to set, because only the upload route writes it', () => {
    const forged = {
      ...body,
      configuredDataSources: [
        {
          key: 'GEMTEX',
          formVersion: 1,
          answers: {},
          variableFile: {
            fileName: 'forged.xlsx',
            fileSize: 1,
            mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            blobName: 'proposal/other/VARIABLE_SELECTION_FILE/abc',
            templateVersion: 99,
            uploadedAt: new Date().toISOString(),
          },
        },
      ],
    };

    const dto = plainToClass(ProposalUpdateDto, forged, { excludeExtraneousValues: true });

    expect(dto.configuredDataSources?.[0]).not.toHaveProperty('variableFile');
  });

  it('keeps the free-text answer of page 3, which the researcher sends with the application', () => {
    const withText = {
      ...body,
      configuredDataSources: [{ key: 'GEMTEX', formVersion: 1, answers: {}, variableText: 'Blood counts' }],
    };

    const dto = plainToClass(ProposalUpdateDto, withText, { excludeExtraneousValues: true });

    expect(dto.configuredDataSources?.[0].variableText).toBe('Blood counts');
  });

  it("is left out of MII's form-schema output", () => {
    const dto = plainToClass(ProposalUpdateDto, body, { excludeExtraneousValues: true });
    const plain = instanceToPlain(dto, { groups: [OutputGroup.FormSchemaOnly], excludeExtraneousValues: true });
    expect(plain.configuredDataSources).toBeUndefined();
  });
});
