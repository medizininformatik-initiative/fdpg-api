import { BadRequestException, NotFoundException } from '@nestjs/common';
import { GuideBlockType } from 'src/modules/guide/enum/guide.enum';
import { TextImageKind } from 'src/modules/guide/images/text-image.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { FormDefinitionState, WizardPage } from '../enum/form-definition.enum';
import { FormGuideTextsService } from '../form-guide-texts.service';
import { checkGuideTexts, GuideTextsProblemCode } from '../utils/guide-texts-rules.util';

const USER = { userId: 'dsadmin-gemtex' } as IRequestUser;
const IMAGE_ID = '6f1c2a8e-3b7d-4c1e-9a2f-1d3e5b7c9a01';
const STATEMENT_ID = '0b9e4d2c-7a1f-4e3b-8c5d-2f6a9e1b3c4d';

describe("a data source's notes (page 2) and statements (page 9), FDPG-6", () => {
  describe('checkGuideTexts (the release check)', () => {
    it('finds nothing in a form without notes and statements: both are optional', () => {
      expect(checkGuideTexts({})).toEqual({ errors: [], warnings: [] });
      expect(checkGuideTexts({ notes: [], statements: [] })).toEqual({ errors: [], warnings: [] });
    });

    it('refuses an empty block and a picture without its alternative text, on page 2', () => {
      const result = checkGuideTexts({
        notes: [
          { type: GuideBlockType.Text, text: {} },
          { type: GuideBlockType.Image, imageId: IMAGE_ID, alt: { de: 'Ablauf' } },
        ],
      });

      expect(result.errors).toEqual([
        { code: GuideTextsProblemCode.NotesEmptyBlock, page: WizardPage.Guide, params: { block: 1 } },
        {
          code: GuideTextsProblemCode.NotesMissingAltText,
          page: WizardPage.Guide,
          params: { block: 2, language: 'en' },
        },
      ]);
    });

    it('only warns about a note in one language, where the other stands in', () => {
      const result = checkGuideTexts({ notes: [{ type: GuideBlockType.Heading, text: { de: 'Hinweis' } }] });

      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([
        { code: GuideTextsProblemCode.NotesMissingLanguage, page: WizardPage.Guide, params: { block: 1, language: 'en' } },
      ]);
    });

    it('refuses a statement that is empty or in one language only, on page 9', () => {
      const result = checkGuideTexts({
        statements: [
          { statementId: 'a', text: {} },
          { statementId: 'b', text: { en: '<p>I agree</p>' } },
        ],
      });

      expect(result.errors).toEqual([
        { code: GuideTextsProblemCode.StatementEmpty, page: WizardPage.FinalCheck, params: { statement: 1 } },
        {
          code: GuideTextsProblemCode.StatementMissingLanguage,
          page: WizardPage.FinalCheck,
          params: { statement: 2, language: 'de' },
        },
      ]);
    });
  });

  describe('FormGuideTextsService', () => {
    const exec = (result: unknown) => ({ exec: jest.fn().mockResolvedValue(result) });
    const formModel = { findOneAndUpdate: jest.fn(), distinct: jest.fn(), exists: jest.fn() };
    const formDefinitionService = { getDraft: jest.fn() };
    const textImageService = { assertKnown: jest.fn(), store: jest.fn(), read: jest.fn() };
    const service = new FormGuideTextsService(
      formModel as never,
      formDefinitionService as never,
      textImageService as never,
    );

    beforeEach(() => {
      jest.resetAllMocks();
      formModel.distinct.mockReturnValue(exec([STATEMENT_ID]));
      formModel.findOneAndUpdate.mockReturnValue({ lean: () => exec({ _id: 'draft' }) });
      formDefinitionService.getDraft.mockResolvedValue({ dataSourceKey: 'GEMTEX' });
    });

    it('cleans the texts, keeps a known statement id, gives a new statement its id and saves the open draft', async () => {
      await service.save(
        ' gemtex ',
        {
          notes: [
            { type: GuideBlockType.Text, text: { de: '<p>Hallo<script>x</script></p>', en: '<p>Hello</p>' } },
            { type: GuideBlockType.Image, imageId: IMAGE_ID, alt: { de: 'Bild', en: 'Picture' } },
          ],
          statements: [
            { statementId: STATEMENT_ID, text: { de: '<p>Ja</p>', en: '<p>Yes</p>' } },
            { text: { de: '<p>Neu</p>', en: '<p>New</p>' } },
          ],
        },
        USER,
      );

      expect(textImageService.assertKnown).toHaveBeenCalledWith(TextImageKind.FormNotes, [IMAGE_ID], 'GEMTEX');
      expect(formModel.distinct).toHaveBeenCalledWith('statements.statementId', { dataSourceKey: 'GEMTEX' });
      const [filter, update] = formModel.findOneAndUpdate.mock.calls[0];
      expect(filter).toEqual({ openDraftOf: 'GEMTEX' });
      expect(update.$set.notes[0].text.de).not.toContain('script');
      expect(update.$set.statements[0].statementId).toBe(STATEMENT_ID);
      expect(update.$set.statements[1].statementId).toEqual(expect.any(String));
      expect(update.$set.statements[1].statementId).not.toBe(STATEMENT_ID);
      expect(update.$set.updatedBy).toBe(USER.userId);
      expect(formDefinitionService.getDraft).toHaveBeenCalledWith('GEMTEX');
    });

    it("refuses a statement id the data source never gave out, such as another data source's", async () => {
      formModel.distinct.mockReturnValue(exec([]));

      await expect(
        service.save('GEMTEX', { notes: [], statements: [{ statementId: STATEMENT_ID, text: { en: 'x' } }] }, USER),
      ).rejects.toThrow(BadRequestException);
      expect(formModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('answers 404 when the data source has no open draft', async () => {
      formModel.findOneAndUpdate.mockReturnValue({ lean: () => exec(null) });

      await expect(service.save('GEMTEX', { notes: [], statements: [] }, USER)).rejects.toThrow(NotFoundException);
    });

    it("serves a picture to researchers only when the released version's notes show it", async () => {
      formModel.exists.mockReturnValue(exec(null));
      await expect(service.readReleasedImage('GEMTEX', 2, IMAGE_ID)).rejects.toThrow(NotFoundException);
      expect(formModel.exists).toHaveBeenCalledWith({
        dataSourceKey: 'GEMTEX',
        state: FormDefinitionState.Released,
        version: 2,
        'notes.imageId': IMAGE_ID,
      });
      expect(textImageService.read).not.toHaveBeenCalled();

      formModel.exists.mockReturnValue(exec({ _id: 'version-2' }));
      textImageService.read.mockResolvedValue({ buffer: Buffer.from('x'), mimetype: 'image/png' });
      await service.readReleasedImage('GEMTEX', 2, IMAGE_ID);
      expect(textImageService.read).toHaveBeenCalledWith(TextImageKind.FormNotes, IMAGE_ID, 'GEMTEX');
    });

    it('stores an uploaded picture as one of the data source\'s notes pictures', async () => {
      const file = { buffer: Buffer.from('x') } as Express.Multer.File;
      await service.uploadImage('gemtex', file, USER);
      expect(textImageService.store).toHaveBeenCalledWith(TextImageKind.FormNotes, file, USER, 'GEMTEX');
    });
  });
});
