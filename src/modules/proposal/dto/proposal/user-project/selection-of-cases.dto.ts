import { DifeSelectionOfCasesDto } from './dife-selection-of-cases.dto';
import { Expose } from 'class-transformer';
import { IsObject, IsOptional, ValidateIf, ValidateNested } from 'class-validator';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { ProposalValidation } from 'src/modules/proposal/enums/porposal-validation.enum';
import { ExposeForDataSources } from 'src/shared/decorators/data-source.decorator';
import { UiNested } from 'src/shared/decorators/ui-widget.decorator';
import { WithIdForObjectDto } from 'src/shared/dto/with-id-for-object.dto';

export class SelectionOfCasesDto extends WithIdForObjectDto {
  @Expose()
  @IsObject()
  @IsOptional({ groups: [ProposalValidation.IsDraft] })
  @UiNested(() => DifeSelectionOfCasesDto)
  @ValidateNested()
  // Legacy DIfE display (PHASE1-RULES decision 2)
  @ExposeForDataSources([PlatformIdentifier.LegacyDife])
  @ValidateIf((o, context) => {
    const proposal = context?.object;
    return proposal?.selectedDataSources?.includes(PlatformIdentifier.LegacyDife);
  })
  difeSelectionOfCases: DifeSelectionOfCasesDto;
}
