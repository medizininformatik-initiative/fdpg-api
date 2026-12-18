import { projectDisplayName, projectFileName } from '../project-name.util';

const title = (projectTitle?: string) => ({ userProject: { generalProjectInformation: { projectTitle } } });

describe('project names (FDPG-7)', () => {
  describe('projectDisplayName', () => {
    it('uses the abbreviation, as today', () => {
      expect(projectDisplayName({ _id: 'id1', projectAbbreviation: 'HEART', ...title('Heart study') })).toBe('HEART');
    });

    it('uses the title when the abbreviation is empty', () => {
      expect(projectDisplayName({ _id: 'id1', projectAbbreviation: ' ', ...title('  Heart study ') })).toBe(
        'Heart study',
      );
      expect(projectDisplayName({ _id: 'id1', ...title('Heart study') })).toBe('Heart study');
    });

    it('uses the id when abbreviation and title are empty', () => {
      expect(projectDisplayName({ _id: 'id1', ...title('') })).toBe('id1');
      expect(projectDisplayName({ _id: { toString: () => 'oid' } })).toBe('oid');
    });

    it('gives an empty text for an object with nothing to name it by', () => {
      expect(projectDisplayName({})).toBe('');
    });
  });

  describe('projectFileName', () => {
    it('uses the abbreviation, as today', () => {
      expect(projectFileName({ _id: 'id1', projectAbbreviation: 'HEART' })).toBe('HEART');
    });

    it('uses the id, never the title, when the abbreviation is empty', () => {
      expect(projectFileName({ _id: 'id1', projectAbbreviation: '' })).toBe('id1');
      expect(projectFileName({ _id: 'id1' })).toBe('id1');
    });
  });
});
