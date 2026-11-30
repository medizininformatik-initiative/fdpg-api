import { readFileSync } from 'fs';
import { join } from 'path';

export interface BuildInfo {
  softwareVersion: string;
  releaseDate: string;
}

const UNKNOWN = 'unknown';

// package.json sits three levels above this file, both in src/ (tests) and in dist/ (runtime).
const PACKAGE_JSON_PATH = join(__dirname, '..', '..', '..', 'package.json');

/** Reads the version and release date of this release from package.json. */
export const readBuildInfo = (packageJsonPath: string = PACKAGE_JSON_PATH): BuildInfo => {
  try {
    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'));
    return {
      softwareVersion: packageJson.version ?? UNKNOWN,
      releaseDate: packageJson.releaseDate ?? UNKNOWN,
    };
  } catch (error) {
    console.warn(`Could not read the version from ${packageJsonPath}: ${error}`);
    return { softwareVersion: UNKNOWN, releaseDate: UNKNOWN };
  }
};

let buildInfo: BuildInfo | undefined;

/** The version and release date, read once and kept for the life of the process. */
export const getBuildInfo = (): BuildInfo => {
  buildInfo ??= readBuildInfo();
  return buildInfo;
};
