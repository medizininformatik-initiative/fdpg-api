import { Proposal } from '../../schema/proposal.schema';
import { setHandInVersion } from '../hand-in-version.util';

type Versioned = Pick<Proposal, 'version' | 'submittedAt' | 'configuredDataSources'>;

const configured = (version: { mayor: number; minor: number }, submittedAt?: Date): Versioned =>
  ({ version, submittedAt, configuredDataSources: [{ key: 'GEMTEX', formVersion: 1 }] }) as Versioned;

describe('setHandInVersion', () => {
  it('gives a configured application 0.1 at its first hand-in, whatever the draft saves counted', () => {
    const proposal = configured({ mayor: 0, minor: 17 });
    setHandInVersion(proposal);
    expect(proposal.version).toEqual({ mayor: 0, minor: 1 });
  });

  it('keeps the minor number the save raised at a later hand-in of a configured application', () => {
    const proposal = configured({ mayor: 0, minor: 5 }, new Date('2026-12-01'));
    setHandInVersion(proposal);
    expect(proposal.version).toEqual({ mayor: 0, minor: 5 });
  });

  it("keeps today's numbering for MII and old DIfE applications", () => {
    const first = { version: { mayor: 0, minor: 9 } } as Versioned;
    setHandInVersion(first);
    expect(first.version).toEqual({ mayor: 1, minor: 0 });

    const again = { version: { mayor: 1, minor: 3 }, submittedAt: new Date(), configuredDataSources: [] } as Versioned;
    setHandInVersion(again);
    expect(again.version).toEqual({ mayor: 2, minor: 0 });
  });

  it("keeps today's numbering for a configured application handed in under it before", () => {
    const proposal = configured({ mayor: 1, minor: 2 }, new Date('2026-12-10'));
    setHandInVersion(proposal);
    expect(proposal.version).toEqual({ mayor: 2, minor: 0 });
  });
});
