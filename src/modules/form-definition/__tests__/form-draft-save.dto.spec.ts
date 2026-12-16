import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { FormDraftSaveDto } from '../dto/form-definition.dto';
import { FormElementType } from '../enum/form-definition.enum';

describe('FormDraftSaveDto', () => {
  it('takes any number of own questions (FDPG-9, FA-4)', async () => {
    const elements = Array.from({ length: 501 }, (_, order) => ({
      page: 4,
      order,
      type: FormElementType.ShortText,
      label: { de: `Frage ${order}`, en: `Question ${order}` },
    }));
    expect(await validate(plainToInstance(FormDraftSaveDto, { basicFields: [], elements }))).toEqual([]);
  });
});
