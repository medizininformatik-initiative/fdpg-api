import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Response } from 'express';
import { DataSourceAccessGuard } from 'src/modules/auth/guards/data-source-access.guard';
import { APPLICATION_ROLES } from 'src/shared/constants/role.constants';
import { ROLES_KEY } from 'src/shared/decorators/role.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { ConfigTemplateController } from '../config-template.controller';
import { OfferedTemplateController } from '../offered-template.controller';
import { VariableSelectionController } from '../variable-selection.controller';

const download = () => ({
  buffer: Buffer.from('bytes'),
  fileName: 'variables.xlsx',
  mimetype: SupportedMimetype.MsExcelX,
});

const responseStub = () => ({ set: jest.fn() }) as unknown as Response;

describe('ConfigTemplateController', () => {
  const service = {
    findAll: jest.fn(),
    findGuidance: jest.fn(),
    saveGuidance: jest.fn(),
    upload: jest.fn(),
    download: jest.fn(),
    discard: jest.fn(),
    requestRelease: jest.fn(),
    uploadGuidanceImage: jest.fn(),
    readGuidanceImage: jest.fn(),
  };
  const controller = new ConfigTemplateController(service as never);
  const request = { user: { userId: 'dsadmin-gemtex' } } as FdpgRequest;

  beforeEach(() => jest.resetAllMocks());

  it.each([
    'findAll',
    'findGuidance',
    'saveGuidance',
    'upload',
    'download',
    'discard',
    'requestRelease',
    'uploadGuidanceImage',
    'getGuidanceImage',
  ])('%s is for a DataSourceAdmin with the key and for Admin, through the data-source access guard', (handler) => {
    const method = ConfigTemplateController.prototype[handler];
    expect(Reflect.getMetadata(ROLES_KEY, method)).toEqual([Role.DataSourceAdmin, Role.Admin]);
    expect(Reflect.getMetadata(GUARDS_METADATA, method)).toContain(DataSourceAccessGuard);
  });

  it('passes each call on with the key, the id, the file and the user', async () => {
    const file = { originalname: 'variables.xlsx' } as Express.Multer.File;
    service.findAll.mockResolvedValue([]);
    service.upload.mockResolvedValue({ _id: 't' });
    service.saveGuidance.mockResolvedValue({ text: { en: 'Mark the rows' } });
    service.requestRelease.mockResolvedValue({ _id: 't' });

    await expect(controller.findAll('GEMTEX')).resolves.toEqual([]);
    await expect(controller.upload('GEMTEX', file, request)).resolves.toEqual({ _id: 't' });
    await controller.saveGuidance('GEMTEX', { text: { en: 'Mark the rows' } }, request);
    await controller.discard('GEMTEX', 't');
    await controller.requestRelease('GEMTEX', 't', { changeNote: { en: 'note' } }, request);

    expect(service.upload).toHaveBeenCalledWith('GEMTEX', file, request.user);
    expect(service.saveGuidance).toHaveBeenCalledWith('GEMTEX', { text: { en: 'Mark the rows' } }, request.user);
    expect(service.discard).toHaveBeenCalledWith('GEMTEX', 't');
    expect(service.requestRelease).toHaveBeenCalledWith('GEMTEX', 't', { en: 'note' }, request.user);
  });

  it('uploads a picture of the guidance and serves it in place, with the stored type and nosniff (FDPG-28)', async () => {
    const file = { originalname: 'shot.png' } as Express.Multer.File;
    service.uploadGuidanceImage.mockResolvedValue({ imageId: 'i' });
    service.readGuidanceImage.mockResolvedValue({ buffer: Buffer.from('png'), mimetype: SupportedMimetype.Png });
    const response = responseStub();

    await expect(controller.uploadGuidanceImage('GEMTEX', file, request)).resolves.toEqual({ imageId: 'i' });
    await controller.getGuidanceImage('GEMTEX', 'i', response);

    expect(service.uploadGuidanceImage).toHaveBeenCalledWith('GEMTEX', file, request.user);
    expect(service.readGuidanceImage).toHaveBeenCalledWith('GEMTEX', 'i');
    const headers = (response.set as jest.Mock).mock.calls[0][0];
    expect(headers).toMatchObject({
      'Content-Type': SupportedMimetype.Png,
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  it('sends the file back under the name it was uploaded with', async () => {
    service.download.mockResolvedValue(download());
    const response = responseStub();

    await controller.download('GEMTEX', 't', response);

    const headers = (response.set as jest.Mock).mock.calls[0][0];
    expect(headers['Content-Type']).toBe(SupportedMimetype.MsExcelX);
    expect(headers['Content-Disposition']).toContain('filename="variables.xlsx"');
  });
});

describe('OfferedTemplateController', () => {
  const templateService = { findReleased: jest.fn(), downloadReleased: jest.fn(), readOfferedGuidanceImage: jest.fn() };
  const configService = { findForResearchers: jest.fn() };
  const controller = new OfferedTemplateController(templateService as never, configService as never);

  beforeEach(() => jest.resetAllMocks());

  it.each(['findReleased', 'download', 'getGuidanceImage'])(
    '%s is open to the application roles, never to a DataSourceAdmin',
    (handler) => {
      const roles = Reflect.getMetadata(ROLES_KEY, OfferedTemplateController.prototype[handler]);
      expect(roles).toEqual([...APPLICATION_ROLES]);
      expect(roles).not.toContain(Role.DataSourceAdmin);
    },
  );

  it('serves a picture of the guidance only for a data source researchers may see (FDPG-28)', async () => {
    configService.findForResearchers.mockRejectedValue(new Error('404'));
    await expect(controller.getGuidanceImage('GEMTEX', 'i', responseStub())).rejects.toThrow('404');
    expect(templateService.readOfferedGuidanceImage).not.toHaveBeenCalled();

    configService.findForResearchers.mockResolvedValue({ key: 'GEMTEX' });
    templateService.readOfferedGuidanceImage.mockResolvedValue({
      buffer: Buffer.from('jpg'),
      mimetype: SupportedMimetype.Jpeg,
    });
    const response = responseStub();
    await controller.getGuidanceImage('GEMTEX', 'i', response);
    expect(templateService.readOfferedGuidanceImage).toHaveBeenCalledWith('GEMTEX', 'i');
    expect((response.set as jest.Mock).mock.calls[0][0]['X-Content-Type-Options']).toBe('nosniff');
  });

  it('asks first whether researchers may see the data source at all', async () => {
    configService.findForResearchers.mockRejectedValue(new Error('404'));
    await expect(controller.findReleased('GEMTEX')).rejects.toThrow('404');
    expect(templateService.findReleased).not.toHaveBeenCalled();
  });

  it('answers 404 while the data source has no released template', async () => {
    configService.findForResearchers.mockResolvedValue({ key: 'GEMTEX' });
    templateService.findReleased.mockResolvedValue(undefined);
    await expect(controller.findReleased('GEMTEX')).rejects.toThrow('GEMTEX has no released template');
  });

  it('serves the released file', async () => {
    configService.findForResearchers.mockResolvedValue({ key: 'GEMTEX' });
    templateService.downloadReleased.mockResolvedValue(download());

    await controller.download('GEMTEX', responseStub());

    expect(templateService.downloadReleased).toHaveBeenCalledWith('GEMTEX');
  });
});

describe('VariableSelectionController', () => {
  const service = { find: jest.fn(), upload: jest.fn(), download: jest.fn(), remove: jest.fn() };
  const controller = new VariableSelectionController(service as never);
  const request = { user: { userId: 'researcher' } } as FdpgRequest;

  beforeEach(() => jest.resetAllMocks());

  // Admin configures data sources and decides releases; the access rules of an application have no place
  // for it, so a route that let it in would hand it every application unchecked.
  it.each(['find', 'download'])('%s is open to the roles that open an application, never to Admin', (handler) => {
    const roles = Reflect.getMetadata(ROLES_KEY, VariableSelectionController.prototype[handler]);

    expect(roles).toEqual(APPLICATION_ROLES.filter((role) => role !== Role.Admin));
    expect(roles).not.toContain(Role.DataSourceAdmin);
  });

  // The file is part of the application, so the roles that fill one in write it: a reviewing office or a site
  // reads it and never replaces or deletes it.
  it.each(['upload', 'remove'])('%s is only for the roles that fill an application in', (handler) => {
    expect(Reflect.getMetadata(ROLES_KEY, VariableSelectionController.prototype[handler])).toEqual([
      Role.Researcher,
      Role.RegisteringMember,
    ]);
  });

  it('passes the application, the key, the file and the user on', async () => {
    const file = { originalname: 'marked.xlsx' } as Express.Multer.File;
    service.find.mockResolvedValue({ key: 'GEMTEX' });
    service.upload.mockResolvedValue({ key: 'GEMTEX' });
    service.remove.mockResolvedValue({ key: 'GEMTEX' });

    await controller.find('p', 'GEMTEX', request);
    await controller.upload('p', 'GEMTEX', file, request);
    await controller.remove('p', 'GEMTEX', request);

    expect(service.find).toHaveBeenCalledWith('p', 'GEMTEX', request.user);
    expect(service.upload).toHaveBeenCalledWith('p', 'GEMTEX', file, request.user);
    expect(service.remove).toHaveBeenCalledWith('p', 'GEMTEX', request.user);
  });
});
