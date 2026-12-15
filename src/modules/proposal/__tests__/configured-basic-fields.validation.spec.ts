import { plainToClass } from 'class-transformer';
import { validate } from 'class-validator';
import { GeneralProjectInformationDto } from '../dto/proposal/user-project/general-project-information.dto';
import { ProposalValidation } from '../enums/porposal-validation.enum';

/**
 * FDPG-7: on a configured application the basic fields a data source can switch off or leave optional are not
 * required by today's rules; the form engine checks them against the data source's settings at hand-in.
 * MII and DIfE applications keep today's rules.
 */
describe('general project information at hand-in (FDPG-7)', () => {
  const handIn = [
    ProposalValidation.Default,
    ProposalValidation.IsNotCreation,
    ProposalValidation.IsNotDraft,
    ProposalValidation.IsNotDraftAndNotRegister,
  ];
  const errorsOf = async (plain: object, groups: string[]) =>
    (await validate(plainToClass(GeneralProjectInformationDto, plain), { groups })).map((error) => error.property);

  const onlyTitle = { projectTitle: 'Title' };

  it('requires the switchable fields of an MII application, as today', async () => {
    const errors = await errorsOf(onlyTitle, [...handIn, ProposalValidation.IsMiiDataSource]);
    expect(errors).toEqual(expect.arrayContaining(['projectFunding', 'desiredStartTimeType', 'keywords']));
  });

  it('leaves them to the data source on a configured application', async () => {
    const errors = await errorsOf(onlyTitle, [...handIn, ProposalValidation.IsConfiguredDataSource]);
    expect(errors).toEqual([]);
  });

  it('still requires the project title, which is always on and always required', async () => {
    const errors = await errorsOf({}, [...handIn, ProposalValidation.IsConfiguredDataSource]);
    expect(errors).toEqual(['projectTitle']);
  });

  it('still checks a value that is given, for example an empty keyword', async () => {
    const errors = await errorsOf({ ...onlyTitle, keywords: ['  '] }, [
      ...handIn,
      ProposalValidation.IsConfiguredDataSource,
    ]);
    expect(errors).toEqual(['keywords']);
  });
});
