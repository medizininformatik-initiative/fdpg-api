import { Test } from '@nestjs/testing';
import { MarkAsDoneDto } from 'src/modules/comment/dto/mark-as-done.dto';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { FdpgChecklistSetDto } from '../../dto/proposal/fdpg-checklist.dto';
import { ResearcherIdentityDto } from '../../dto/proposal/participants/researcher.dto';
import { SetProposalStatusDto } from '../../dto/set-status.dto';
import { ProposalMiscController } from '../proposal-misc.controller';
import { ProposalMiscService } from '../../services/proposal-misc.service';
import { SetFdpgCheckNotesDto } from '../../dto/set-fdpg-check-notes.dto';
import { BadRequestException, PipeTransform } from '@nestjs/common';
import { PIPES_METADATA } from '@nestjs/common/constants';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { UpdateDeadlinesDto } from '../../dto/update-deadlines.dto';
import { SetProjectComponentsDto } from '../../dto/set-project-components.dto';
import { DueDateEnum } from '../../enums/due-date.enum';
import { ProposalValidationPipe } from '../../validation.pipe';

describe('ProposalMiscController', () => {
  let proposalController: ProposalMiscController;
  let proposalMiscService: ProposalMiscService;

  const request = {
    user: {
      userId: 'string',
      firstName: 'string',
      lastName: 'string',
      fullName: 'string',
      email: 'string',
      username: 'string',
      email_verified: true,
      roles: [Role.Researcher],
      singleKnownRole: Role.Researcher,
      isFromLocation: false,
      isKnownLocation: false,
    },
  } as FdpgRequest;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ProposalMiscController],
    })
      .useMocker((token) => {
        if (typeof token === 'function') {
          return Object.fromEntries(
            Object.getOwnPropertyNames(token.prototype)
              .filter((key) => key !== 'constructor')
              .map((key) => [key, jest.fn()]),
          );
        }
      })
      .compile();

    proposalMiscService = moduleRef.get<ProposalMiscService>(ProposalMiscService);
    proposalController = moduleRef.get<ProposalMiscController>(ProposalMiscController);
  });

  describe('getResearcherInfo', () => {
    it('should return the participating researcher info', async () => {
      const params = {
        id: 'mongoId',
      };
      const result = [{ some: 'thingToTest' }] as unknown as ResearcherIdentityDto[];
      jest.spyOn(proposalMiscService, 'getResearcherInfo').mockResolvedValue(result);

      expect(await proposalController.getResearcherInfo(params, request)).toBe(result);
      expect(proposalMiscService.getResearcherInfo).toHaveBeenCalledWith(params.id, request.user);
    });
  });

  describe('setDeadlines', () => {
    const getBodyPipe = (): PipeTransform =>
      Reflect.getMetadata(PIPES_METADATA, ProposalMiscController.prototype.setDeadlines)[0];
    const validateBody = (body: unknown) =>
      getBodyPipe().transform(body, { type: 'body', metatype: UpdateDeadlinesDto, data: undefined });

    it('should pass the id, the deadlines and the user to the service', async () => {
      const params = { id: 'mongoId' };
      const input = { [DueDateEnum.DUE_DAYS_FDPG_CHECK]: '2027-06-01T08:00:00.000Z' } as UpdateDeadlinesDto;
      jest.spyOn(proposalMiscService, 'setDeadlines');

      await proposalController.setDeadlines(params, input, request);
      expect(proposalMiscService.setDeadlines).toHaveBeenCalledWith(params.id, input, request.user);
    });

    it('should accept ISO dates and null', async () => {
      const body = {
        [DueDateEnum.DUE_DAYS_FDPG_CHECK]: '2027-06-01T08:00:00.000Z',
        [DueDateEnum.DUE_DAYS_LOCATION_CHECK]: '2027-07-01',
        [DueDateEnum.DUE_DAYS_LOCATION_CONTRACTING]: null,
      };

      await expect(validateBody(body)).resolves.toEqual(body);
    });

    it.each([['abc'], [20270601], [true], [{}]])('should refuse the value %p with 400', async (value) => {
      await expect(validateBody({ [DueDateEnum.DUE_DAYS_FINISHED_PROJECT]: value })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should drop unknown keys', async () => {
      const body = { [DueDateEnum.DUE_DAYS_DATA_CORRUPT]: null, somethingElse: 'x', _id: 'y' };

      await expect(validateBody(body)).resolves.toEqual({ [DueDateEnum.DUE_DAYS_DATA_CORRUPT]: null });
    });
  });

  describe('setProjectComponents', () => {
    const validateBody = (body: unknown) =>
      new ProposalValidationPipe().transform(body, {
        type: 'body',
        metatype: SetProjectComponentsDto,
        data: undefined,
      });
    const name = (length: number) => 'x'.repeat(length);

    it('should pass the id, the list and the user to the service', async () => {
      const params = { id: 'mongoId' };
      const input = { projectComponents: [{ name: 'Alpha' }] } as SetProjectComponentsDto;
      jest.spyOn(proposalMiscService, 'setProjectComponents');

      await proposalController.setProjectComponents(params, input, request);
      expect(proposalMiscService.setProjectComponents).toHaveBeenCalledWith(params.id, input, request.user);
    });

    it('should trim names and drop unknown fields', async () => {
      const result = (await validateBody({
        projectComponents: [
          { _id: '6741f0c2a1b2c3d4e5f60711', name: '  Alpha ', crossedOut: true, extra: 1 },
          { name: name(200) },
        ],
        other: 'x',
      })) as SetProjectComponentsDto;

      expect(result.projectComponents).toEqual([
        { _id: '6741f0c2a1b2c3d4e5f60711', name: 'Alpha', crossedOut: true },
        { name: name(200) },
      ]);
      expect(result).not.toHaveProperty('other');
    });

    it.each([
      ['an empty list', { projectComponents: [] }],
      ['no list', {}],
      ['31 entries', { projectComponents: Array.from({ length: 31 }, (_, index) => ({ name: `Entry ${index}` })) }],
      ['an empty name', { projectComponents: [{ name: '   ' }] }],
      ['a name of 201 characters', { projectComponents: [{ name: name(201) }] }],
      ['a name that is not a string', { projectComponents: [{ name: 12 }] }],
      ['an id that is not a Mongo id', { projectComponents: [{ _id: 'abc', name: 'Alpha' }] }],
      ['crossedOut that is not a boolean', { projectComponents: [{ name: 'Alpha', crossedOut: 'yes' }] }],
    ])('should refuse %s with 400', async (_label, body) => {
      await expect(validateBody(body)).rejects.toThrow(ValidationException);
    });
  });

  describe('setStatus', () => {
    it('should set the status of the proposal', async () => {
      const params = {
        id: 'mongoId',
      };
      const input = new SetProposalStatusDto();
      jest.spyOn(proposalMiscService, 'setStatus');

      await proposalController.setStatus(params, input, request);
      expect(proposalMiscService.setStatus).toHaveBeenCalledWith(params.id, input.value, request.user);
    });
  });

  describe('setFdpgChecklist', () => {
    it('should set the fdpg checklist of the proposal', async () => {
      const params = {
        id: 'mongoId',
      };
      const input = new FdpgChecklistSetDto();
      jest.spyOn(proposalMiscService, 'setFdpgChecklist');

      await proposalController.setFdpgChecklist(params, input, request);
      expect(proposalMiscService.setFdpgChecklist).toHaveBeenCalledWith(params.id, input, request.user);
    });
  });

  describe('markSectionAsDone', () => {
    it('should mark a proposal section as done', async () => {
      const params = {
        mainId: 'mainId-mongoId',
        subId: 'subId-mongoId',
      };

      const input = new MarkAsDoneDto();

      jest.spyOn(proposalMiscService, 'markSectionAsDone');

      await proposalController.markSectionAsDone(params, input, request);
      expect(proposalMiscService.markSectionAsDone).toHaveBeenCalledWith(
        params.mainId,
        params.subId,
        input.value,
        request.user,
      );
    });
  });

  describe('setFdpgCheckNotes', () => {
    it('should set the fdpg checkNotes of the proposal', async () => {
      const params = {
        id: 'mongoId',
      };
      const input = new SetFdpgCheckNotesDto();
      jest.spyOn(proposalMiscService, 'setFdpgCheckNotes');

      await proposalController.setFdpgCheckNotes(params, input, request);
      expect(proposalMiscService.setFdpgCheckNotes).toHaveBeenCalledWith(params.id, input.value, request.user);
    });
  });

  describe('getPdfProposalFile', () => {
    it('should generate and return a pdf of the draft proposal', async () => {
      const params = {
        id: 'mongoId',
      };
      jest.spyOn(proposalMiscService, 'getPdfProposalFile').mockImplementation(() => {
        return {} as any;
      });

      await proposalController.getPdfProposalFile(params, request);
      expect(proposalMiscService.getPdfProposalFile).toHaveBeenCalledWith(params.id, request.user);
    });
  });

  describe('getLocationCsvDownloadLink', () => {
    it('should return download link for location CSV', async () => {
      const params = {
        id: 'mongoId',
      };
      const mockDownloadResponse = {
        downloadUrl: 'https://storage.example.com/temp/csv-downloads/mongoId/1234567890-location-contracting-info.csv',
        filename: 'location-contracting-info-TEST_PROJECT-2024-01-15.csv',
        expiresAt: '2024-01-15T15:00:00.000Z',
      };

      jest.spyOn(proposalMiscService, 'generateLocationCsvDownloadLink').mockResolvedValue(mockDownloadResponse);

      const result = await proposalController.getLocationCsvDownloadLink(params, request);

      expect(proposalMiscService.generateLocationCsvDownloadLink).toHaveBeenCalledWith(params.id, request.user);
      expect(result).toEqual(mockDownloadResponse);
    });
  });
});
