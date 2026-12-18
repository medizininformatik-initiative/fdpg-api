import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EXAMPLE_MAX_LENGTH } from '../constants/element-limits.constants';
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

  it('refuses an example text over 5,000 characters, as "Check for problems" does (S11)', async () => {
    const withExample = (text: string) =>
      plainToInstance(FormDraftSaveDto, {
        basicFields: [],
        elements: [
          {
            page: 4,
            order: 0,
            type: FormElementType.LongText,
            label: { en: 'Aim' },
            example: { de: 'kurz', en: text },
          },
        ],
      });

    expect(await validate(withExample('x'.repeat(EXAMPLE_MAX_LENGTH)))).toEqual([]);
    const errors = await validate(withExample('x'.repeat(EXAMPLE_MAX_LENGTH + 1)));
    expect(JSON.stringify(errors)).toContain('maxLength');
  });
});
