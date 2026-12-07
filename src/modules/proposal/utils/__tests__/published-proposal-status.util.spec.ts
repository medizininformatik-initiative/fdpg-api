import { ProposalStatus } from '../../enums/proposal-status.enum';
import { getPublishedProposalStatus } from '../published-proposal-status.util';

describe('getPublishedProposalStatus', () => {
  const expected: Record<ProposalStatus, string> = {
    [ProposalStatus.Draft]: 'Projekt veröffentlicht ',
    [ProposalStatus.Rejected]: 'Projekt veröffentlicht ',
    [ProposalStatus.Archived]: 'Projekt beendet',
    [ProposalStatus.Rework]: 'Projekt veröffentlicht ',
    [ProposalStatus.FdpgCheck]: 'Projekt veröffentlicht ',
    [ProposalStatus.LocationCheck]: 'Projekt veröffentlicht ',
    [ProposalStatus.Contracting]: 'Projekt veröffentlicht ',
    [ProposalStatus.ExpectDataDelivery]: 'Daten oder Analysergebnisse werden bereitgestellt',
    [ProposalStatus.DataResearch]: 'Analyse läuft',
    [ProposalStatus.DataCorrupt]: 'Projekt veröffentlicht ',
    [ProposalStatus.FinishedProject]: 'Projekt beendet',
    [ProposalStatus.ReadyToArchive]: 'Projekt beendet',
    [ProposalStatus.ReadyToPublish]: 'Projekt veröffentlicht ',
    [ProposalStatus.Published]: 'Projekt veröffentlicht ',
  };

  it.each(Object.values(ProposalStatus))('maps %s', (status) => {
    expect(getPublishedProposalStatus(status)).toBe(expected[status]);
  });

  it('shows "Projekt veröffentlicht " with its trailing space when there is no status', () => {
    expect(getPublishedProposalStatus(undefined)).toBe('Projekt veröffentlicht ');
    expect(getPublishedProposalStatus()).toBe('Projekt veröffentlicht ');
  });
});
