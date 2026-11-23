import { ProposalType } from '../proposal/enums/proposal-type.enum';
import { isEmailSuppressed } from './is-email-suppressed.util';

describe('isEmailSuppressed', () => {
  it('is true for a registration copied with "Register Project"', () => {
    expect(
      isEmailSuppressed({
        type: ProposalType.RegisteringForm,
        registerInfo: { isInternalRegistration: true, originalProposalId: 'originalProposalId' },
      } as any),
    ).toBe(true);
  });

  it.each([
    ['a form registration', { type: ProposalType.RegisteringForm, registerInfo: { isInternalRegistration: false } }],
    ['a registration without registerInfo', { type: ProposalType.RegisteringForm }],
    ['a registration whose registerInfo has no flag', { type: ProposalType.RegisteringForm, registerInfo: {} }],
    [
      'a proposal that carries the flag',
      { type: ProposalType.ApplicationForm, registerInfo: { isInternalRegistration: true } },
    ],
    [
      'a registration whose flag is truthy but not true',
      { type: ProposalType.RegisteringForm, registerInfo: { isInternalRegistration: 'true' } },
    ],
    ['null', null],
    ['undefined', undefined],
  ])('is false for %s', (_label, proposal) => {
    expect(isEmailSuppressed(proposal as any)).toBe(false);
  });
});
