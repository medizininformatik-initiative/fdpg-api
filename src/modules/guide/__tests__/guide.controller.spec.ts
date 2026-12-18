import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Response } from 'express';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { ROLES_KEY } from 'src/shared/decorators/role.decorator';
import { APPLICATION_ROLES } from 'src/shared/constants/role.constants';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { GuideController } from '../guide.controller';
import { GuideService } from '../guide.service';
import { GuideBlockType } from '../enum/guide.enum';
import { TextImageService } from '../images/text-image.service';

describe('GuideController (FDPG-6)', () => {
  const service = {
    getCurrent: jest.fn(),
    getDraft: jest.fn(),
    saveDraft: jest.fn(),
    discardDraft: jest.fn(),
    deployDraft: jest.fn(),
    isImageReleased: jest.fn(),
  };
  const images = { store: jest.fn(), read: jest.fn(), assertKnown: jest.fn() };
  const controller = new GuideController(service as unknown as GuideService, images as unknown as TextImageService);
  const IMAGE = '3f0a1c2e-1111-4222-8333-444455556666';
  const png = { buffer: Buffer.from('png'), mimetype: SupportedMimetype.Png };
  const responseStub = () => ({ set: jest.fn() }) as unknown as Response;
  const as = (...roles: Role[]) => ({ user: { userId: 'u-1', roles } }) as unknown as FdpgRequest;
  const request = { user: { userId: 'admin-1' } } as FdpgRequest;

  beforeEach(() => jest.resetAllMocks());

  it.each(['getDraft', 'saveDraft', 'discardDraft', 'deployDraft', 'uploadImage'])(
    '%s is for Admin only: the FDPG office and DataSourceAdmins do not edit the guide',
    (handler) => {
      expect(Reflect.getMetadata(ROLES_KEY, GuideController.prototype[handler])).toEqual([Role.Admin]);
    },
  );

  it('lets every application role and DataSourceAdmin read the released version (FDPG-17 preview)', () => {
    const roles: Role[] = Reflect.getMetadata(ROLES_KEY, GuideController.prototype.getCurrent);
    expect(roles).toEqual([...APPLICATION_ROLES, Role.DataSourceAdmin]);
    expect(roles).toContain(Role.Researcher);
  });

  it('lets the roles that read the released guide request its pictures (FDPG-6)', () => {
    expect(Reflect.getMetadata(ROLES_KEY, GuideController.prototype.getImage)).toEqual([
      ...APPLICATION_ROLES,
      Role.DataSourceAdmin,
    ]);
  });

  it('stores an uploaded picture as a guide picture', async () => {
    const file = { originalname: 'steps.png' } as Express.Multer.File;
    images.store.mockResolvedValue({ imageId: IMAGE });
    await expect(controller.uploadImage(file, request)).resolves.toEqual({ imageId: IMAGE });
    expect(images.store).toHaveBeenCalledWith('GUIDE', file, request.user);
  });

  it('serves Admin every guide picture, the draft included, in place and with nosniff', async () => {
    images.read.mockResolvedValue(png);
    const response = responseStub();

    await controller.getImage(IMAGE, as(Role.Admin), response);

    expect(service.isImageReleased).not.toHaveBeenCalled();
    expect(images.read).toHaveBeenCalledWith('GUIDE', IMAGE);
    expect((response.set as jest.Mock).mock.calls[0][0]).toMatchObject({
      'Content-Type': SupportedMimetype.Png,
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  it.each([Role.Researcher, Role.FdpgMember, Role.DataSourceAdmin])(
    'serves %s only the pictures of the released version',
    async (role) => {
      service.isImageReleased.mockResolvedValue(false);
      await expect(controller.getImage(IMAGE, as(role), responseStub())).rejects.toThrow(NotFoundException);
      expect(images.read).not.toHaveBeenCalled();

      service.isImageReleased.mockResolvedValue(true);
      images.read.mockResolvedValue(png);
      await controller.getImage(IMAGE, as(role), responseStub());
      expect(images.read).toHaveBeenCalledWith('GUIDE', IMAGE);
    },
  );

  it('refuses a draft whose image block names a picture that is not a guide picture', async () => {
    images.assertKnown.mockRejectedValue(new BadRequestException('Unknown picture'));
    const dto = { blocks: [{ type: GuideBlockType.Image, imageId: IMAGE }], statements: [] };

    await expect(controller.saveDraft(dto, request)).rejects.toThrow(BadRequestException);

    expect(images.assertKnown).toHaveBeenCalledWith('GUIDE', [IMAGE]);
    expect(service.saveDraft).not.toHaveBeenCalled();
  });

  it('passes each call on, with the user for the writes', async () => {
    service.getCurrent.mockResolvedValue({ version: 1 });
    service.getDraft.mockResolvedValue({ problems: [] });
    service.saveDraft.mockResolvedValue({ problems: [] });
    service.deployDraft.mockResolvedValue({ version: 2 });
    const dto = { blocks: [], statements: [] };

    await expect(controller.getCurrent()).resolves.toEqual({ version: 1 });
    await expect(controller.getDraft()).resolves.toEqual({ problems: [] });
    await expect(controller.saveDraft(dto, request)).resolves.toEqual({ problems: [] });
    await expect(controller.discardDraft()).resolves.toBeUndefined();
    await expect(controller.deployDraft(request)).resolves.toEqual({ version: 2 });

    expect(service.saveDraft).toHaveBeenCalledWith(dto, request.user);
    expect(service.discardDraft).toHaveBeenCalled();
    expect(service.deployDraft).toHaveBeenCalledWith(request.user);
  });
});
