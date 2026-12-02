import { BadRequestException } from '@nestjs/common';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { validateDataDeliveryAllowed } from '../validate-data-delivery-allowed.util';

describe('validateDataDeliveryAllowed', () => {
  const allowedStatuses = [
    ProposalStatus.ExpectDataDelivery,
    ProposalStatus.DataResearch,
    ProposalStatus.DataCorrupt,
    ProposalStatus.FinishedProject,
    ProposalStatus.ReadyToArchive,
    ProposalStatus.Archived,
  ];
  const refusedStatuses = Object.values(ProposalStatus).filter((status) => !allowedStatuses.includes(status));

  it('covers every status in exactly one of the two lists', () => {
    expect(allowedStatuses.length + refusedStatuses.length).toBe(Object.values(ProposalStatus).length);
    expect(refusedStatuses).toEqual(expect.arrayContaining([ProposalStatus.Contracting, ProposalStatus.Draft]));
  });

  it.each(allowedStatuses)('allows a data delivery in %s', (status) => {
    expect(() => validateDataDeliveryAllowed({ status, statusBeforeFinish: undefined })).not.toThrow();
  });

  it.each(refusedStatuses)('refuses a data delivery in %s', (status) => {
    expect(() => validateDataDeliveryAllowed({ status, statusBeforeFinish: undefined })).toThrow(
      new BadRequestException(`A project in status ${status} cannot get a data delivery.`),
    );
  });

  it.each([ProposalStatus.FinishedProject, ProposalStatus.ReadyToArchive, ProposalStatus.Archived])(
    'refuses a data delivery in %s for a project finished from CONTRACTING',
    (status) => {
      expect(() => validateDataDeliveryAllowed({ status, statusBeforeFinish: ProposalStatus.Contracting })).toThrow(
        new BadRequestException('A project finished before data delivery cannot get a data delivery.'),
      );
    },
  );

  it.each([ProposalStatus.ExpectDataDelivery, ProposalStatus.DataResearch, undefined])(
    'allows a data delivery for a project finished from %p',
    (statusBeforeFinish) => {
      expect(() =>
        validateDataDeliveryAllowed({ status: ProposalStatus.FinishedProject, statusBeforeFinish }),
      ).not.toThrow();
    },
  );

  // An API version without statusBeforeFinish can return a project to DATA_RESEARCH and leave the value behind.
  it.each([ProposalStatus.ExpectDataDelivery, ProposalStatus.DataResearch, ProposalStatus.DataCorrupt])(
    'ignores a stale CONTRACTING origin in %s',
    (status) => {
      expect(() =>
        validateDataDeliveryAllowed({ status, statusBeforeFinish: ProposalStatus.Contracting }),
      ).not.toThrow();
    },
  );
});
