import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ConfigReleaseKind, ConfigReleaseStatus } from 'src/modules/config-release/enum/config-release.enum';
import { VariableMethod } from 'src/modules/data-source-config/enum/data-source-config.enum';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { ConfigUpload } from 'src/shared/enums/upload-purpose.enum';
import { TemplateStatus } from '../enum/config-template.enum';
import { ConfigTemplateService } from '../service/config-template.service';
import { uploadedFile, xlsxWith } from './template-fixture';

const ID = '65c000000000000000000001';
const OTHER_ID = '65c000000000000000000002';
const USER = { userId: 'dsadmin-gemtex', fullName: 'Dana Source' } as never;

const storedTemplate = (overrides: Record<string, unknown> = {}) => ({
  _id: ID,
  dataSourceKey: 'GEMTEX',
  fileName: 'variables.xlsx',
  fileSize: 2048,
  mimetype: SupportedMimetype.MsExcelX,
  blobName: 'data-source-configs/templates/abc',
  fdpgFormat: true,
  columns: ['Item', 'Description', 'Needed (x)'],
  uploadedBy: 'dsadmin-gemtex',
  uploadedAt: new Date('2026-12-14T09:00:00Z'),
  ...overrides,
});

const releaseRequest = (overrides: Record<string, unknown> = {}) => ({
  _id: 'request-1',
  dataSourceKey: 'GEMTEX',
  kind: ConfigReleaseKind.Template,
  targetId: ID,
  status: ConfigReleaseStatus.Pending,
  requestedBy: 'dsadmin-gemtex',
  requestedAt: new Date('2026-12-14T10:00:00Z'),
  ...overrides,
});

describe('ConfigTemplateService', () => {
  const lean = (result: unknown) => ({ lean: jest.fn().mockResolvedValue(result) });
  const sortedLean = (result: unknown) => ({
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(result),
  });
  const chained = (result: unknown) => ({ exec: jest.fn().mockResolvedValue(result) });

  const templateModel = {
    find: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    create: jest.fn(),
    deleteOne: jest.fn(),
    exists: jest.fn(),
    aggregate: jest.fn(),
  };
  const guidanceModel = { findOne: jest.fn(), findOneAndUpdate: jest.fn() };
  const configReleaseModel = { find: jest.fn(), findOne: jest.fn(), exists: jest.fn() };
  const configReleaseService = { create: jest.fn(), deleteById: jest.fn() };
  const dataSourceConfigService = { findByKey: jest.fn() };
  const storageService = { uploadFile: jest.fn(), deleteBlob: jest.fn(), getObject: jest.fn() };
  const textImageService = { store: jest.fn(), read: jest.fn(), assertKnown: jest.fn() };
  const service = new ConfigTemplateService(
    templateModel as never,
    guidanceModel as never,
    configReleaseModel as never,
    configReleaseService as never,
    dataSourceConfigService as never,
    storageService as never,
    textImageService as never,
  );

  const given = (templates: unknown[], requests: unknown[] = []) => {
    templateModel.find.mockReturnValue(lean(templates));
    configReleaseModel.find.mockReturnValue(lean(requests));
  };

  beforeEach(() => {
    jest.resetAllMocks();
    dataSourceConfigService.findByKey.mockResolvedValue({ key: 'GEMTEX', variableMethod: VariableMethod.A });
    templateModel.create.mockImplementation(async (doc) => ({ toObject: () => ({ _id: 'new', ...doc }) }));
    templateModel.exists.mockResolvedValue({ _id: ID });
    templateModel.aggregate.mockResolvedValue([]);
    storageService.uploadFile.mockResolvedValue(undefined);
    storageService.deleteBlob.mockResolvedValue(undefined);
    given([]);
  });

  describe('every route of the data source', () => {
    it('normalises the key and refuses a data source without a record (404) or with another method (409)', async () => {
      dataSourceConfigService.findByKey.mockResolvedValueOnce(null);
      await expect(service.findAll(' gemtex ')).rejects.toThrow(NotFoundException);
      expect(dataSourceConfigService.findByKey).toHaveBeenCalledWith('GEMTEX');

      dataSourceConfigService.findByKey.mockResolvedValueOnce({ key: 'RKI_PANEL', variableMethod: VariableMethod.B });
      await expect(service.findAll('RKI_PANEL')).rejects.toThrow(ConflictException);
    });
  });

  describe('status', () => {
    it('is a draft while no request was made', async () => {
      given([storedTemplate()]);
      const [template] = await service.findAll('GEMTEX');
      expect([template.status, template.version]).toEqual([TemplateStatus.Draft, undefined]);
    });

    it('waits while a request waits, and is sent back once the latest was sent back', async () => {
      given([storedTemplate()], [releaseRequest()]);
      expect((await service.findAll('GEMTEX'))[0].status).toBe(TemplateStatus.Pending);

      given([storedTemplate()], [releaseRequest({ status: ConfigReleaseStatus.SentBack, sendBackReason: 'No' })]);
      const [sentBack] = await service.findAll('GEMTEX');
      expect([sentBack.status, sentBack.releaseRequest?.sendBackReason]).toEqual([TemplateStatus.SentBack, 'No']);
    });

    it('reads the version off the template: the highest is released, an earlier one is retired', async () => {
      given([storedTemplate({ version: 1 }), storedTemplate({ _id: OTHER_ID, version: 2 })]);
      const byId = Object.fromEntries((await service.findAll('GEMTEX')).map((row) => [row._id, row.status]));
      expect(byId).toEqual({ [ID]: TemplateStatus.Retired, [OTHER_ID]: TemplateStatus.Released });
    });
  });

  describe('upload', () => {
    const file = async () =>
      uploadedFile(await xlsxWith(['Item', 'Description', 'Needed (x)']), 'variables.xlsx', SupportedMimetype.MsExcelX);

    it('stores the file through the shared upload check and keeps what the header row says', async () => {
      const stored = await service.upload('GEMTEX', await file(), USER);

      const [blobName, , , purpose] = storageService.uploadFile.mock.calls[0];
      expect([blobName.startsWith('data-source-configs/templates/'), purpose]).toEqual([
        true,
        ConfigUpload.VariableTemplate,
      ]);
      expect(blobName).not.toContain('GEMTEX');
      expect([stored.fdpgFormat, stored.columns, stored.status]).toEqual([
        true,
        ['Item', 'Description', 'Needed (x)'],
        TemplateStatus.Draft,
      ]);
    });

    it('refuses a workbook with macros and takes the stored file away again', async () => {
      const macro = uploadedFile(
        await xlsxWith(['Item'], { macros: true }),
        'variables.xlsx',
        SupportedMimetype.MsExcelX,
      );
      await expect(service.upload('GEMTEX', macro, USER)).rejects.toThrow(BadRequestException);
      expect(storageService.deleteBlob).toHaveBeenCalledTimes(1);
      expect(templateModel.create).not.toHaveBeenCalled();
    });

    it('is refused while a template of the data source waits for release', async () => {
      given([storedTemplate()], [releaseRequest()]);
      await expect(service.upload('GEMTEX', await file(), USER)).rejects.toThrow(ConflictException);
      expect(storageService.uploadFile).not.toHaveBeenCalled();
    });

    it('replaces the open template and removes its file', async () => {
      given([storedTemplate()]);
      configReleaseModel.exists.mockResolvedValue(null);
      templateModel.deleteOne.mockResolvedValue({ deletedCount: 1 });

      await service.upload('GEMTEX', await file(), USER);

      expect(templateModel.deleteOne).toHaveBeenCalledWith({
        _id: ID,
        dataSourceKey: 'GEMTEX',
        version: { $exists: false },
      });
      expect(storageService.deleteBlob).toHaveBeenCalledWith('data-source-configs/templates/abc');
    });

    it('keeps a template that was asked for release while the upload ran', async () => {
      given([storedTemplate()]);
      configReleaseModel.exists.mockResolvedValue({ _id: 'request-1' });

      await service.upload('GEMTEX', await file(), USER);

      expect(templateModel.deleteOne).not.toHaveBeenCalled();
      expect(storageService.deleteBlob).not.toHaveBeenCalled();
    });

    it('refuses an empty upload', async () => {
      await expect(service.upload('GEMTEX', undefined, USER)).rejects.toThrow(BadRequestException);
    });
  });

  describe('requestRelease', () => {
    it('needs a change note', async () => {
      given([storedTemplate()]);
      await expect(service.requestRelease('GEMTEX', ID, { de: '  ' }, USER)).rejects.toThrow(BadRequestException);
      expect(configReleaseService.create).not.toHaveBeenCalled();
    });

    it('creates the TEMPLATE request for an open template', async () => {
      given([storedTemplate()]);
      configReleaseService.create.mockResolvedValue(releaseRequest());

      const result = await service.requestRelease('GEMTEX', ID, { en: 'The first template' }, USER);

      expect(configReleaseService.create).toHaveBeenCalledWith({
        dataSourceKey: 'GEMTEX',
        kind: ConfigReleaseKind.Template,
        targetId: ID,
        changeNote: { en: 'The first template' },
        requestedBy: 'dsadmin-gemtex',
        requestedByName: 'Dana Source',
      });
      expect(result.status).toBe(TemplateStatus.Pending);
    });

    it('takes the request back when the template was replaced in the meantime', async () => {
      given([storedTemplate()]);
      configReleaseService.create.mockResolvedValue(releaseRequest());
      templateModel.exists.mockResolvedValue(null);

      await expect(service.requestRelease('GEMTEX', ID, { en: 'gone' }, USER)).rejects.toThrow(ConflictException);
      expect(configReleaseService.deleteById).toHaveBeenCalledWith('request-1');
    });

    it('refuses a template that is already released', async () => {
      given([storedTemplate({ version: 1 })]);
      await expect(service.requestRelease('GEMTEX', ID, { en: 'again' }, USER)).rejects.toThrow(ConflictException);
    });

    it('refuses an id of another data source', async () => {
      given([storedTemplate()]);
      await expect(service.requestRelease('GEMTEX', OTHER_ID, { en: 'x' }, USER)).rejects.toThrow(NotFoundException);
    });
  });

  describe('release', () => {
    it('gives the template the next number of its data source', async () => {
      templateModel.aggregate.mockResolvedValue([{ _id: 'GEMTEX', version: 2 }]);
      templateModel.findOneAndUpdate.mockReturnValue(chained(storedTemplate({ version: 3 })));

      await expect(service.release(releaseRequest() as never)).resolves.toBe(3);
      expect(templateModel.findOneAndUpdate.mock.calls[0][0]).toEqual({
        _id: ID,
        dataSourceKey: 'GEMTEX',
        version: { $exists: false },
      });
    });

    it('counts from 1 for the first template', async () => {
      templateModel.findOneAndUpdate.mockReturnValue(chained(storedTemplate({ version: 1 })));
      await expect(service.release(releaseRequest() as never)).resolves.toBe(1);
    });

    it('refuses a template that already carries a version', async () => {
      templateModel.findOneAndUpdate.mockReturnValue(chained(null));
      await expect(service.release(releaseRequest() as never)).rejects.toThrow(ConflictException);
    });
  });

  describe('discard', () => {
    it('removes an open template with its file', async () => {
      given([storedTemplate()]);
      configReleaseModel.exists.mockResolvedValue(null);
      templateModel.deleteOne.mockResolvedValue({ deletedCount: 1 });

      await service.discard('GEMTEX', ID);

      expect(storageService.deleteBlob).toHaveBeenCalledWith('data-source-configs/templates/abc');
    });

    it('refuses a released template', async () => {
      given([storedTemplate({ version: 1 })]);
      await expect(service.discard('GEMTEX', ID)).rejects.toThrow(ConflictException);
    });
  });

  describe('guidance', () => {
    it('cleans the formatted text and keeps the allowed formatting', async () => {
      guidanceModel.findOneAndUpdate.mockImplementation(async (_filter, update) => ({
        dataSourceKey: 'GEMTEX',
        ...update.$set,
      }));

      const saved = await service.saveGuidance(
        'GEMTEX',
        { text: { en: '<p>Mark <strong>x</strong></p><script>alert(1)</script>' } },
        USER,
      );

      expect(saved.text).toEqual({ de: undefined, en: '<p>Mark <strong>x</strong></p>' });
    });

    it('removes guidance without visible text, by unsetting the stored text', async () => {
      guidanceModel.findOneAndUpdate.mockImplementation(async (_filter, update) => ({ ...update.$set }));

      const saved = await service.saveGuidance('GEMTEX', { text: { de: '<p><br></p>' } }, USER);

      expect(saved.text).toBeUndefined();
      // Mongoose drops a field set to `undefined`, so only an explicit $unset really clears the stored text.
      const [, update] = guidanceModel.findOneAndUpdate.mock.calls.at(-1);
      expect(update.$unset).toEqual({ text: 1, images: 1 });
      expect(update.$set).not.toHaveProperty('text');
    });

    it('stores the text itself when there is one', async () => {
      guidanceModel.findOneAndUpdate.mockImplementation(async (_filter, update) => ({ ...update.$set }));

      await service.saveGuidance('GEMTEX', { text: { en: '<p>Mark the rows</p>' } }, USER);

      const [, update] = guidanceModel.findOneAndUpdate.mock.calls.at(-1);
      expect(update.$unset).toEqual({ images: 1 });
      expect(update.$set.text).toEqual({ de: undefined, en: '<p>Mark the rows</p>' });
    });
  });

  describe('pictures of the guidance (FDPG-28)', () => {
    const IMAGE = '3f0a1c2e-1111-4222-8333-444455556666';
    const OTHER_IMAGE = '3f0a1c2e-1111-4222-8333-777788889999';

    beforeEach(() => {
      dataSourceConfigService.findByKey.mockResolvedValue({ key: 'GEMTEX', variableMethod: VariableMethod.A });
    });

    it('stores the pictures with their alternative text, after checking they belong to this data source', async () => {
      guidanceModel.findOneAndUpdate.mockImplementation(async (_filter, update) => ({ ...update.$set }));
      textImageService.assertKnown.mockResolvedValue(undefined);

      const saved = await service.saveGuidance(
        'GEMTEX',
        { text: { en: '<p>Mark the rows</p>' }, images: [{ imageId: IMAGE, alt: { de: ' Bild ', en: 'Picture' } }] },
        USER,
      );

      expect(textImageService.assertKnown).toHaveBeenCalledWith('VARIABLE_GUIDANCE', [IMAGE], 'GEMTEX');
      expect(saved.images).toEqual([{ imageId: IMAGE, alt: { de: 'Bild', en: 'Picture' } }]);
      const [, update] = guidanceModel.findOneAndUpdate.mock.calls.at(-1);
      expect(update.$unset).toBeUndefined();
    });

    it('keeps guidance that has pictures but no text', async () => {
      guidanceModel.findOneAndUpdate.mockImplementation(async (_filter, update) => ({ ...update.$set }));

      const saved = await service.saveGuidance(
        'GEMTEX',
        { images: [{ imageId: IMAGE, alt: { de: 'Bild', en: 'Picture' } }] },
        USER,
      );

      expect(saved.images).toHaveLength(1);
      const [, update] = guidanceModel.findOneAndUpdate.mock.calls.at(-1);
      expect(update.$unset).toEqual({ text: 1 });
    });

    it.each([
      ['no alternative text', undefined],
      ['German only', { de: 'Bild' }],
      ['English only', { en: 'Picture' }],
      ['blank English', { de: 'Bild', en: '   ' }],
    ])('refuses a picture with %s, and stores nothing', async (_case, alt) => {
      await expect(service.saveGuidance('GEMTEX', { images: [{ imageId: IMAGE, alt }] }, USER)).rejects.toThrow(
        BadRequestException,
      );
      expect(guidanceModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('refuses a picture named twice', async () => {
      const image = { imageId: IMAGE, alt: { de: 'Bild', en: 'Picture' } };
      await expect(service.saveGuidance('GEMTEX', { images: [image, image] }, USER)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('refuses a picture of another data source or of the guide', async () => {
      textImageService.assertKnown.mockRejectedValue(new BadRequestException('Unknown picture'));
      await expect(
        service.saveGuidance('GEMTEX', { images: [{ imageId: IMAGE, alt: { de: 'Bild', en: 'Picture' } }] }, USER),
      ).rejects.toThrow(BadRequestException);
      expect(guidanceModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('uploads a picture for a Method A data source only', async () => {
      const file = { buffer: Buffer.from('x') } as Express.Multer.File;
      textImageService.store.mockResolvedValue({ imageId: IMAGE });
      await expect(service.uploadGuidanceImage(' gemtex ', file, USER)).resolves.toEqual({ imageId: IMAGE });
      expect(textImageService.store).toHaveBeenCalledWith('VARIABLE_GUIDANCE', file, USER, 'GEMTEX');

      dataSourceConfigService.findByKey.mockResolvedValue({ key: 'DIFE', variableMethod: VariableMethod.B });
      await expect(service.uploadGuidanceImage('DIFE', file, USER)).rejects.toThrow(ConflictException);
    });

    it('reads for the editor any picture uploaded for this data source', async () => {
      textImageService.read.mockResolvedValue({ buffer: Buffer.from('png'), mimetype: SupportedMimetype.Png });
      await service.readGuidanceImage('GEMTEX', OTHER_IMAGE);
      expect(textImageService.read).toHaveBeenCalledWith('VARIABLE_GUIDANCE', OTHER_IMAGE, 'GEMTEX');
    });

    it('serves researchers only the pictures of the saved guidance', async () => {
      guidanceModel.findOne.mockReturnValue(lean({ images: [{ imageId: IMAGE, alt: { de: 'Bild', en: 'Picture' } }] }));
      textImageService.read.mockResolvedValue({ buffer: Buffer.from('png'), mimetype: SupportedMimetype.Png });

      await expect(service.readOfferedGuidanceImage('GEMTEX', IMAGE)).resolves.toEqual({
        buffer: Buffer.from('png'),
        mimetype: SupportedMimetype.Png,
      });
      await expect(service.readOfferedGuidanceImage('GEMTEX', OTHER_IMAGE)).rejects.toThrow(NotFoundException);
      expect(textImageService.read).toHaveBeenCalledTimes(1);
    });
  });

  describe('what researchers read', () => {
    it('serves the highest released version with the guidance and the date of the release', async () => {
      templateModel.findOne.mockReturnValue(sortedLean(storedTemplate({ version: 2 })));
      guidanceModel.findOne.mockReturnValue(lean({ text: { en: 'Mark the rows' }, updatedBy: 'dsadmin-gemtex' }));
      configReleaseModel.findOne.mockReturnValue(
        lean(releaseRequest({ status: ConfigReleaseStatus.Released, decidedAt: new Date('2026-12-15T08:00:00Z') })),
      );

      const released = await service.findReleased(' gemtex ');

      expect([released?.version, released?.fdpgFormat, released?.guidance?.text]).toEqual([
        2,
        true,
        { en: 'Mark the rows' },
      ]);
      expect(released?.releasedAt).toEqual(new Date('2026-12-15T08:00:00Z'));
    });

    it('serves nothing while no version is released', async () => {
      templateModel.findOne.mockReturnValue(sortedLean(null));
      await expect(service.findReleased('GEMTEX')).resolves.toBeUndefined();
    });

    it('does not ask the data-source record: the caller has already settled what researchers may see', async () => {
      templateModel.findOne.mockReturnValue(sortedLean(null));
      await service.findReleased('GEMTEX');
      expect(dataSourceConfigService.findByKey).not.toHaveBeenCalled();
    });
  });

  describe('the template behind a release request', () => {
    it('still reads a version a later release replaced as retired', async () => {
      templateModel.find.mockReturnValue(lean([storedTemplate({ version: 1 })]));
      templateModel.aggregate.mockResolvedValue([{ _id: 'GEMTEX', version: 3 }]);
      configReleaseModel.find.mockReturnValue(lean([releaseRequest({ status: ConfigReleaseStatus.Released })]));

      const found = await service.findTarget(releaseRequest({ status: ConfigReleaseStatus.Released }) as never);

      expect(found?.status).toBe(TemplateStatus.Retired);
      expect(found?.version).toBe(1);
    });

    it('reads the newest version as released', async () => {
      templateModel.find.mockReturnValue(lean([storedTemplate({ version: 3 })]));
      templateModel.aggregate.mockResolvedValue([{ _id: 'GEMTEX', version: 3 }]);
      configReleaseModel.find.mockReturnValue(lean([releaseRequest({ status: ConfigReleaseStatus.Released })]));

      const found = await service.findTarget(releaseRequest({ status: ConfigReleaseStatus.Released }) as never);

      expect(found?.status).toBe(TemplateStatus.Released);
    });

    it('has nothing for a template that is gone', async () => {
      templateModel.find.mockReturnValue(lean([]));
      templateModel.aggregate.mockResolvedValue([]);

      expect(await service.findTarget(releaseRequest() as never)).toBeUndefined();
    });
  });
});
