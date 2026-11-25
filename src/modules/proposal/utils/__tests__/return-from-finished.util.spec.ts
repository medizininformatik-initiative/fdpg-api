import { HistoryEventType } from '../../enums/history-event.enum';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { Proposal } from '../../schema/proposal.schema';
import { getStatusBeforeFinish, hasBeenInDataResearch, isReturnFromFinished } from '../return-from-finished.util';

describe('return-from-finished util', () => {
  describe('getStatusBeforeFinish', () => {
    it.each([ProposalStatus.Contracting, ProposalStatus.ExpectDataDelivery, ProposalStatus.DataResearch])(
      'returns the stored origin %s',
      (statusBeforeFinish) => {
        expect(getStatusBeforeFinish({ statusBeforeFinish })).toBe(statusBeforeFinish);
      },
    );

    it('returns DATA_RESEARCH for a project finished without a stored origin', () => {
      expect(getStatusBeforeFinish({ statusBeforeFinish: undefined })).toBe(ProposalStatus.DataResearch);
      expect(getStatusBeforeFinish({} as Pick<Proposal, 'statusBeforeFinish'>)).toBe(ProposalStatus.DataResearch);
    });
  });

  describe('isReturnFromFinished', () => {
    it.each([ProposalStatus.Contracting, ProposalStatus.ExpectDataDelivery])(
      'is true from FINISHED_PROJECT to %s',
      (newStatus) => {
        expect(isReturnFromFinished(ProposalStatus.FinishedProject, newStatus)).toBe(true);
      },
    );

    it.each(
      Object.values(ProposalStatus).filter(
        (status) => status !== ProposalStatus.Contracting && status !== ProposalStatus.ExpectDataDelivery,
      ),
    )('is false from FINISHED_PROJECT to %s', (newStatus) => {
      expect(isReturnFromFinished(ProposalStatus.FinishedProject, newStatus)).toBe(false);
    });

    it.each(Object.values(ProposalStatus).filter((status) => status !== ProposalStatus.FinishedProject))(
      'is false from %s, whatever the target',
      (oldStatus) => {
        expect(isReturnFromFinished(oldStatus, ProposalStatus.Contracting)).toBe(false);
        expect(isReturnFromFinished(oldStatus, ProposalStatus.ExpectDataDelivery)).toBe(false);
      },
    );
  });

  describe('hasBeenInDataResearch', () => {
    it('is true when the history has a DATA_RESEARCH entry', () => {
      const history = [{ type: HistoryEventType.ProposalContracting }, { type: HistoryEventType.ProposalDataResearch }];

      expect(hasBeenInDataResearch({ history } as unknown as Pick<Proposal, 'history'>)).toBe(true);
    });

    it('is false when the history has no DATA_RESEARCH entry', () => {
      const history = [{ type: HistoryEventType.ProposalContracting }, { type: HistoryEventType.ProposalFinished }];

      expect(hasBeenInDataResearch({ history } as unknown as Pick<Proposal, 'history'>)).toBe(false);
    });

    it('is false for an empty or missing history', () => {
      expect(hasBeenInDataResearch({ history: [] })).toBe(false);
      expect(hasBeenInDataResearch({} as Pick<Proposal, 'history'>)).toBe(false);
    });
  });
});
