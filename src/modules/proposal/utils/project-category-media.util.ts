// Media library IDs of the category images on the public project register (WordPress).
// TMF confirmed the IDs are the same on prelive and live (FDPG-50, Q13).
// The registration form offers the same keys: fdpg-webapp
// src/pages/Proposals/UserProjectInformation/GeneralProjectInformation.vue.
export const PROJECT_CATEGORY_MEDIA_IDS = {
  category1: 1273, // Decision support
  category2: 3560, // COVID-19/intensive care medicine
  category3: 1150, // Rare diseases
  category4: 4922, // Care/quality management
  category5: 4129, // Biomarkers/laboratory/microbiology
  category6: 771, // Oncology/pathology
  category7: 3532, // Nervous system diseases/Parkinson's disease
  category8: 3937, // Mental illnesses
  category9: 1148, // Cardiovascular diseases
  category10: 778, // Effects of medications
  category11: 1152, // Stroke
} as const satisfies Record<string, number>;

export type ProjectCategory = keyof typeof PROJECT_CATEGORY_MEDIA_IDS;

const isProjectCategory = (value: string): value is ProjectCategory => Object.hasOwn(PROJECT_CATEGORY_MEDIA_IDS, value);

export const getProjectCategoryMediaId = (category: string | null | undefined): number | undefined =>
  typeof category === 'string' && isProjectCategory(category) ? PROJECT_CATEGORY_MEDIA_IDS[category] : undefined;
