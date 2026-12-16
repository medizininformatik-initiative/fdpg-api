import { hasText } from './optional-basic-fields.util';

interface INamedProject {
  _id?: unknown;
  projectAbbreviation?: string | null;
  userProject?: { generalProjectInformation?: { projectTitle?: string | null } | null } | null;
}

/**
 * The name that stands for a project in e-mails, logs and lists: its abbreviation; for an application to a configured
 * data source that left the abbreviation empty (FDPG-7), its project title, and before the title is typed in, its id.
 * MII applications always have an abbreviation, so they read as today.
 */
export const projectDisplayName = (project: INamedProject): string => {
  if (hasText(project.projectAbbreviation)) {
    return project.projectAbbreviation;
  }
  const title = project.userProject?.generalProjectInformation?.projectTitle;
  if (hasText(title)) {
    return title.trim();
  }
  return String(project._id ?? '');
};

/**
 * The start of a file name for a project's downloads: its abbreviation, or its id when the abbreviation is empty
 * (FDPG-7). The title is not used here: it is long and may hold characters a file name cannot.
 */
export const projectFileName = (project: Pick<INamedProject, '_id' | 'projectAbbreviation'>): string =>
  hasText(project.projectAbbreviation) ? project.projectAbbreviation : String(project._id ?? '');
