import { BadRequestException, ConflictException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import {
  FinalCheckErrorCode,
  GuideBlockType,
  GuideProblemCode,
  GuideProblemLevel,
  GuideState,
} from '../enum/guide.enum';
import { GuideDraftSaveDto } from '../dto/guide.dto';
import { GuideService } from '../guide.service';
import { GuideVersion } from '../schema/guide-version.schema';

/** A query whose `exec()` answers `value`, for the chains the service uses. */
const query = (value: unknown) => {
  const chain = {
    sort: jest.fn(() => chain),
    lean: jest.fn(() => chain),
    exec: jest.fn().mockResolvedValue(value),
  };
  return chain;
};

const IMAGE = '3f0a1c2e-1111-4222-8333-444455556666';

const RELEASED: GuideVersion = {
  state: GuideState.Released,
  version: 2,
  blocks: [{ type: GuideBlockType.Heading, text: { de: 'Vorab', en: 'Before' } }],
  statements: [
    { statementId: 'st-1', text: { de: '<p>Eins</p>', en: '<p>One</p>' } },
    { statementId: 'st-2', text: { de: '<p>Zwei</p>', en: '<p>Two</p>' } },
  ],
};

describe('GuideService (FDPG-6)', () => {
  let service: GuideService;
  const model = { findOne: jest.fn(), findOneAndUpdate: jest.fn(), deleteOne: jest.fn(), distinct: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [GuideService, { provide: getModelToken(GuideVersion.name), useValue: model }],
    }).compile();
    service = module.get(GuideService);
  });

  describe('confirmFinalCheck', () => {
    it('returns the statements as worded in the current version when all are ticked', async () => {
      model.findOne.mockReturnValue(query(RELEASED));

      const result = await service.confirmFinalCheck({ guideVersion: 2, confirmedStatementIds: ['st-2', 'st-1'] });

      expect(result).toEqual({
        guideVersion: 2,
        statements: [
          { statementId: 'st-1', text: { de: '<p>Eins</p>', en: '<p>One</p>' } },
          { statementId: 'st-2', text: { de: '<p>Zwei</p>', en: '<p>Two</p>' } },
        ],
        dataSources: [],
      });
      expect(model.findOne).toHaveBeenCalledWith({ state: GuideState.Released });
    });

    it('refuses a hand-in while a statement is not ticked, naming it', async () => {
      model.findOne.mockReturnValue(query(RELEASED));

      const error = await service
        .confirmFinalCheck({ guideVersion: 2, confirmedStatementIds: ['st-1'] })
        .catch((e) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse()).toEqual(
        expect.objectContaining({ code: FinalCheckErrorCode.StatementsNotConfirmed, missing: ['st-2'], unknown: [] }),
      );
    });

    it('refuses a statement id the version does not hold', async () => {
      model.findOne.mockReturnValue(query(RELEASED));

      const error = await service
        .confirmFinalCheck({ guideVersion: 2, confirmedStatementIds: ['st-1', 'st-2', 'st-9'] })
        .catch((e) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse()).toEqual(expect.objectContaining({ unknown: ['st-9'] }));
    });

    it.each([
      ['an older version', { guideVersion: 1, confirmedStatementIds: ['st-1', 'st-2'] }],
      ['no version', { confirmedStatementIds: ['st-1', 'st-2'] }],
    ])('refuses %s with 409 so that the researcher reads the current statements', async (_name, handIn) => {
      model.findOne.mockReturnValue(query(RELEASED));

      const error = await service.confirmFinalCheck(handIn).catch((e) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse()).toEqual(
        expect.objectContaining({ code: FinalCheckErrorCode.StatementsChanged, guideVersion: 2 }),
      );
    });

    it('refuses a hand-in without any final check with 400 while statements are released', async () => {
      model.findOne.mockReturnValue(query(RELEASED));

      const error = await service.confirmFinalCheck(undefined).catch((e) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse()).toEqual(
        expect.objectContaining({
          code: FinalCheckErrorCode.StatementsNotConfirmed,
          missing: ['st-1', 'st-2'],
          unknown: [],
        }),
      );
    });

    it('lets the hand-in through and stores nothing while nothing is released', async () => {
      model.findOne.mockReturnValue(query(null));

      await expect(service.confirmFinalCheck(undefined)).resolves.toBeUndefined();
      await expect(service.confirmFinalCheck({ confirmedStatementIds: [] })).resolves.toBeUndefined();
    });

    it('refuses a version that was never released', async () => {
      model.findOne.mockReturnValue(query(null));

      await expect(service.confirmFinalCheck({ guideVersion: 1, confirmedStatementIds: [] })).rejects.toThrow(
        ConflictException,
      );
    });

    it('accepts a released version without statements', async () => {
      model.findOne.mockReturnValue(query({ ...RELEASED, statements: [] }));

      await expect(service.confirmFinalCheck({ guideVersion: 2, confirmedStatementIds: [] })).resolves.toEqual({
        guideVersion: 2,
        statements: [],
        dataSources: [],
      });
    });

    describe("a chosen data source's statements (FDPG-6)", () => {
      const fromSource = {
        key: 'GEMTEX',
        formVersion: 3,
        statements: [{ statementId: 'ds-1', text: { de: '<p>Ja</p>', en: '<p>Yes</p>' } }],
      };

      it('requires them next to the shared ones and returns them with their form version', async () => {
        model.findOne.mockReturnValue(query(RELEASED));

        await expect(
          service.confirmFinalCheck({ guideVersion: 2, confirmedStatementIds: ['st-1', 'st-2'] }, [fromSource]),
        ).rejects.toMatchObject({ response: { code: FinalCheckErrorCode.StatementsNotConfirmed, missing: ['ds-1'] } });

        const result = await service.confirmFinalCheck(
          { guideVersion: 2, confirmedStatementIds: ['st-1', 'st-2', 'ds-1'] },
          [fromSource],
        );
        expect(result?.dataSources).toEqual([fromSource]);
      });

      it('requires them while no shared guide is released, and stores no guide version', async () => {
        model.findOne.mockReturnValue(query(null));

        await expect(service.confirmFinalCheck(undefined, [fromSource])).rejects.toMatchObject({
          response: { code: FinalCheckErrorCode.StatementsNotConfirmed, missing: ['ds-1'] },
        });
        await expect(service.confirmFinalCheck({ confirmedStatementIds: ['ds-1'] }, [fromSource])).resolves.toEqual({
          guideVersion: undefined,
          statements: [],
          dataSources: [fromSource],
        });
      });

      it('leaves out a data source without statements, and needs nothing when none has any', async () => {
        model.findOne.mockReturnValue(query(null));
        const empty = { ...fromSource, statements: [] };

        await expect(service.confirmFinalCheck(undefined, [empty])).resolves.toBeUndefined();
      });
    });
  });

  describe('problemsOf', () => {
    it('finds nothing to release in an empty draft', () => {
      expect(service.problemsOf({ blocks: [], statements: [] })).toEqual([
        { level: GuideProblemLevel.Error, code: GuideProblemCode.NothingToRelease },
      ]);
    });

    it('reports empty blocks, list items and statements as errors, and a missing language in the guide as a warning', () => {
      const problems = service.problemsOf({
        blocks: [
          { type: GuideBlockType.Heading, text: { de: 'Vorab' } },
          { type: GuideBlockType.Text, text: {} },
          { type: GuideBlockType.List, items: [{ de: 'a', en: 'a' }, {}, { en: 'c' }] },
          { type: GuideBlockType.Note, text: { de: 'x', en: 'x' } },
        ],
        statements: [
          { statementId: 's1', text: {} },
          { statementId: 's2', text: { en: 'only English' } },
        ],
      });

      expect(problems).toEqual([
        { level: GuideProblemLevel.Error, code: GuideProblemCode.EmptyBlock, block: 2 },
        { level: GuideProblemLevel.Error, code: GuideProblemCode.EmptyBlock, block: 3, item: 2 },
        { level: GuideProblemLevel.Error, code: GuideProblemCode.EmptyStatement, statement: 1 },
        { level: GuideProblemLevel.Error, code: GuideProblemCode.MissingLanguage, statement: 2, language: 'de' },
        { level: GuideProblemLevel.Warning, code: GuideProblemCode.MissingLanguage, block: 1, language: 'en' },
        { level: GuideProblemLevel.Warning, code: GuideProblemCode.MissingLanguage, block: 3, item: 3, language: 'de' },
      ]);
    });

    it('blocks the release of a statement in one language only, in either language', () => {
      expect(
        service.problemsOf({
          blocks: [],
          statements: [
            { statementId: 's1', text: { de: 'nur Deutsch' } },
            { statementId: 's2', text: { de: 'beide', en: 'both' } },
            { statementId: 's3', text: { en: 'only English' } },
          ],
        }),
      ).toEqual([
        { level: GuideProblemLevel.Error, code: GuideProblemCode.MissingLanguage, statement: 1, language: 'en' },
        { level: GuideProblemLevel.Error, code: GuideProblemCode.MissingLanguage, statement: 3, language: 'de' },
      ]);
    });

    it('accepts statements without a guide text, and a guide without statements', () => {
      expect(service.problemsOf({ blocks: [], statements: RELEASED.statements })).toEqual([]);
      expect(service.problemsOf({ blocks: RELEASED.blocks, statements: [] })).toEqual([]);
    });

    // FDPG-6, agreed with TMF: every picture has its alternative text in German and English, checked at release.
    it('blocks the release of a picture without its alternative text in either language, or without a file', () => {
      expect(
        service.problemsOf({
          blocks: [
            { type: GuideBlockType.Image, imageId: IMAGE, alt: { de: 'Bild', en: 'Picture' } },
            { type: GuideBlockType.Image, imageId: IMAGE, alt: { de: 'Bild' } },
            { type: GuideBlockType.Image, imageId: IMAGE },
            { type: GuideBlockType.Image, alt: { de: 'Bild', en: 'Picture' } },
          ],
          statements: [],
        }),
      ).toEqual([
        { level: GuideProblemLevel.Error, code: GuideProblemCode.MissingAltText, block: 2, language: 'en' },
        { level: GuideProblemLevel.Error, code: GuideProblemCode.MissingAltText, block: 3, language: 'de' },
        { level: GuideProblemLevel.Error, code: GuideProblemCode.MissingAltText, block: 3, language: 'en' },
        { level: GuideProblemLevel.Error, code: GuideProblemCode.EmptyBlock, block: 4 },
      ]);
    });
  });

  describe('pictures (FDPG-6)', () => {
    const saveWith = async (blocks: GuideDraftSaveDto['blocks']) => {
      model.distinct.mockReturnValue(query([]));
      model.findOne.mockReturnValue(query(null));
      model.findOneAndUpdate.mockImplementation((_filter, update) =>
        query({ state: GuideState.Draft, ...update.$set, statements: [] }),
      );
      return service.saveDraft({ blocks, statements: [] }, { userId: 'admin-1' });
    };

    it('stores an image block with its trimmed alternative text and nothing else', async () => {
      const draft = await saveWith([
        {
          type: GuideBlockType.Image,
          imageId: IMAGE,
          alt: { de: '  Die neun Schritte ', en: 'The nine steps' },
          text: { de: '<p>ignored</p>' },
        },
      ]);

      const [, update] = model.findOneAndUpdate.mock.calls[0];
      expect(update.$set.blocks).toEqual([
        { type: GuideBlockType.Image, imageId: IMAGE, alt: { de: 'Die neun Schritte', en: 'The nine steps' } },
      ]);
      expect(draft.blocks).toEqual([
        { type: GuideBlockType.Image, imageId: IMAGE, alt: { de: 'Die neun Schritte', en: 'The nine steps' } },
      ]);
      expect(draft.problems).toEqual([]);
    });

    it('refuses an alternative text longer than 250 characters', async () => {
      await expect(
        saveWith([{ type: GuideBlockType.Image, imageId: IMAGE, alt: { de: 'x'.repeat(251), en: 'ok' } }]),
      ).rejects.toThrow(BadRequestException);
    });

    it('refuses to release a draft with a picture that lacks an alternative text', async () => {
      model.findOne.mockReturnValueOnce(
        query({
          state: GuideState.Draft,
          blocks: [{ type: GuideBlockType.Image, imageId: IMAGE, alt: { en: 'x' } }],
          statements: [],
        }),
      );

      await expect(service.deployDraft({ userId: 'admin-1' })).rejects.toThrow(BadRequestException);
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('collects the pictures a draft names, once each', () => {
      expect(
        GuideService.imageIdsOf({
          blocks: [
            { type: GuideBlockType.Image, imageId: IMAGE },
            { type: GuideBlockType.Text, text: { de: 'x' } },
            { type: GuideBlockType.Image, imageId: IMAGE },
            { type: GuideBlockType.Image },
          ],
        }),
      ).toEqual([IMAGE]);
    });

    it('says whether the newest released version shows a picture', async () => {
      model.findOne.mockReturnValue(
        query({ ...RELEASED, blocks: [{ type: GuideBlockType.Image, imageId: IMAGE, alt: { de: 'a', en: 'a' } }] }),
      );
      await expect(service.isImageReleased(IMAGE)).resolves.toBe(true);
      await expect(service.isImageReleased('3f0a1c2e-0000-4000-8000-000000000000')).resolves.toBe(false);

      model.findOne.mockReturnValue(query(null));
      await expect(service.isImageReleased(IMAGE)).resolves.toBe(false);
    });
  });
});
