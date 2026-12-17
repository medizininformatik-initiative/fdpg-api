import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { getBuildInfo, readBuildInfo } from '../build-info.util';

describe('build info', () => {
  it('reads the version and release date from the package.json of this service', () => {
    const packageJson = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf-8'));
    expect(getBuildInfo()).toEqual({
      softwareVersion: packageJson.version,
      releaseDate: packageJson.releaseDate,
    });
  });

  it('has a semantic version and a release date in YYYY-MM-DD form', () => {
    const { softwareVersion, releaseDate } = getBuildInfo();
    expect(softwareVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(releaseDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(new Date(releaseDate).toISOString().slice(0, 10)).toBe(releaseDate);
  });

  describe('readBuildInfo', () => {
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'build-info-'));
      jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
      jest.restoreAllMocks();
    });

    it('marks missing fields as unknown', () => {
      const path = join(dir, 'package.json');
      writeFileSync(path, JSON.stringify({ name: 'x' }));
      expect(readBuildInfo(path)).toEqual({ softwareVersion: 'unknown', releaseDate: 'unknown' });
    });

    it('returns unknown and warns when the file cannot be read', () => {
      expect(readBuildInfo(join(dir, 'missing.json'))).toEqual({ softwareVersion: 'unknown', releaseDate: 'unknown' });
      expect(console.warn).toHaveBeenCalled();
    });
  });
});
