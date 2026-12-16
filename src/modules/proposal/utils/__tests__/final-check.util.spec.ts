import { BadRequestException } from '@nestjs/common';
import { FinalCheckErrorCode } from 'src/modules/guide/enum/guide.enum';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { ProposalType } from '../../enums/proposal-type.enum';
import { Proposal } from '../../schema/proposal.schema';
import {
  addFinalCheckConfirmation,
  isConfiguredHandIn,
  isHandIn,
  refuseConfiguredHandInOutsidePageNine,
} from '../final-check.util';

const configured = { configuredDataSources: [{ key: 'GEMTEX', formVersion: 1, answers: {} }] };
const mii = { configuredDataSources: undefined };

describe('final-check.util (FDPG-6)', () => {
  describe('isHandIn', () => {
    it.each([
      [undefined, ProposalStatus.FdpgCheck, true],
      [null, ProposalStatus.FdpgCheck, true],
      [ProposalStatus.Draft, ProposalStatus.FdpgCheck, true],
      [ProposalStatus.Rework, ProposalStatus.FdpgCheck, true],
      [ProposalStatus.Draft, ProposalStatus.Draft, false],
      [ProposalStatus.FdpgCheck, ProposalStatus.Rework, false],
      [ProposalStatus.FdpgCheck, ProposalStatus.LocationCheck, false],
      [ProposalStatus.Published, ProposalStatus.FdpgCheck, false],
    ])('from %s to %s: %p', (oldStatus, newStatus, expected) => {
      expect(isHandIn(oldStatus as ProposalStatus, newStatus)).toBe(expected);
    });
  });

  describe('isConfiguredHandIn', () => {
    it('is the hand-in of an application that holds a configured data source before or after the change', () => {
      const configured = { configuredDataSources: [{ key: 'GEMTEX' }] };
      expect(
        isConfiguredHandIn([configured, { configuredDataSources: [] }], ProposalStatus.Draft, ProposalStatus.FdpgCheck),
      ).toBe(true);
      expect(isConfiguredHandIn([{}, configured], ProposalStatus.Rework, ProposalStatus.FdpgCheck)).toBe(true);
      expect(isConfiguredHandIn([{}, {}], ProposalStatus.Draft, ProposalStatus.FdpgCheck)).toBe(false);
      expect(isConfiguredHandIn([configured], ProposalStatus.FdpgCheck, ProposalStatus.Rework)).toBe(false);
    });

    it('is never the hand-in of a registering form, which is registered as today', () => {
      const registering = { ...configured, type: ProposalType.RegisteringForm };
      expect(isConfiguredHandIn([registering], ProposalStatus.Draft, ProposalStatus.FdpgCheck)).toBe(false);
      expect(isConfiguredHandIn([registering, registering], ProposalStatus.Rework, ProposalStatus.FdpgCheck)).toBe(
        false,
      );
      expect(() =>
        refuseConfiguredHandInOutsidePageNine([registering], ProposalStatus.Draft, ProposalStatus.FdpgCheck),
      ).not.toThrow();
    });
  });

  describe('refuseConfiguredHandInOutsidePageNine', () => {
    it('refuses the hand-in of a configured application, before or after the change', () => {
      for (const versions of [[configured], [mii, configured], [configured, mii]]) {
        let error: unknown;
        try {
          refuseConfiguredHandInOutsidePageNine(versions, ProposalStatus.Draft, ProposalStatus.FdpgCheck);
        } catch (e) {
          error = e;
        }
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toEqual(
          expect.objectContaining({ code: FinalCheckErrorCode.HandInOnPageNine }),
        );
      }
    });

    it('leaves MII applications and every other status change as today', () => {
      expect(() =>
        refuseConfiguredHandInOutsidePageNine([mii, mii], ProposalStatus.Draft, ProposalStatus.FdpgCheck),
      ).not.toThrow();
      expect(() => refuseConfiguredHandInOutsidePageNine([configured], null, ProposalStatus.Draft)).not.toThrow();
      expect(() =>
        refuseConfiguredHandInOutsidePageNine([configured], ProposalStatus.FdpgCheck, ProposalStatus.Rework),
      ).not.toThrow();
    });
  });

  describe('addFinalCheckConfirmation', () => {
    const confirmed = {
      guideVersion: 2,
      statements: [{ statementId: 's', text: { en: '<p>Yes</p>' } }],
      dataSources: [],
    };

    it('adds one entry with the application version and the researcher', () => {
      const proposal = { version: { mayor: 2, minor: 0 } } as Proposal;
      addFinalCheckConfirmation(proposal, confirmed, { userId: 'r-1' });
      addFinalCheckConfirmation(proposal, { ...confirmed, guideVersion: 3 }, { userId: 'r-1' });

      expect(proposal.finalCheckConfirmations).toEqual([
        {
          proposalVersion: { mayor: 2, minor: 0 },
          guideVersion: 2,
          statements: confirmed.statements,
          confirmedAt: expect.any(Date),
          confirmedBy: 'r-1',
        },
        expect.objectContaining({ guideVersion: 3 }),
      ]);
    });

    it("stores each data source's statements with its form version, and no guide version when none is released", () => {
      const proposal = { version: { mayor: 0, minor: 1 } } as Proposal;
      const dataSources = [
        { key: 'GEMTEX', formVersion: 3, statements: [{ statementId: 'd', text: { en: 'I agree' } }] },
      ];
      addFinalCheckConfirmation(proposal, { statements: [], dataSources }, { userId: 'r-1' });

      expect(proposal.finalCheckConfirmations).toEqual([
        {
          proposalVersion: { mayor: 0, minor: 1 },
          statements: [],
          dataSources,
          confirmedAt: expect.any(Date),
          confirmedBy: 'r-1',
        },
      ]);
    });

    it('adds nothing while no statements are released', () => {
      const proposal = { version: { mayor: 1, minor: 0 } } as Proposal;
      addFinalCheckConfirmation(proposal, undefined, { userId: 'r-1' });
      expect(proposal.finalCheckConfirmations).toBeUndefined();
    });
  });
});
