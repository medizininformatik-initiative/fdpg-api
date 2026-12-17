import { getProjectCategoryMediaId, PROJECT_CATEGORY_MEDIA_IDS } from '../project-category-media.util';

describe('project-category-media.util', () => {
  const expectedMediaIds = {
    category1: 1273,
    category2: 3560,
    category3: 1150,
    category4: 4922,
    category5: 4129,
    category6: 771,
    category7: 3532,
    category8: 3937,
    category9: 1148,
    category10: 778,
    category11: 1152,
  };

  describe('PROJECT_CATEGORY_MEDIA_IDS', () => {
    it('should hold the media ID of every category image', () => {
      expect(PROJECT_CATEGORY_MEDIA_IDS).toEqual(expectedMediaIds);
    });

    it('should hold exactly the categories of the registration form, in order', () => {
      // The web app test GeneralProjectInformation.spec.ts holds the same list of categories,
      // so a category added on one side only fails a test on that side.
      expect(Object.keys(PROJECT_CATEGORY_MEDIA_IDS)).toEqual([
        'category1',
        'category2',
        'category3',
        'category4',
        'category5',
        'category6',
        'category7',
        'category8',
        'category9',
        'category10',
        'category11',
      ]);
    });
  });

  describe('getProjectCategoryMediaId', () => {
    it.each(Object.entries(expectedMediaIds))('should return the media ID of %s', (category, mediaId) => {
      expect(getProjectCategoryMediaId(category)).toBe(mediaId);
    });

    it.each([
      [undefined],
      [null],
      [''],
      ['Some Category'],
      ['category0'],
      ['category12'],
      ['Category1'],
      [' category1'],
      ['category1 '],
      ['toString'],
      ['__proto__'],
      ['constructor'],
      ['hasOwnProperty'],
    ])('should return undefined for %p', (category) => {
      expect(getProjectCategoryMediaId(category)).toBeUndefined();
    });
  });
});
