import { ConfigReleaseStatus } from 'src/modules/config-release/enum/config-release.enum';
import { ConfigRelease } from 'src/modules/config-release/schema/config-release.schema';
import { WaveFileStatus } from '../enum/data-dictionary.enum';
import { WaveFile } from '../schema/wave-file.schema';

/** A file with the status read from its release requests, and its latest request. */
export type WaveFileWithStatus<T extends Pick<WaveFile, '_id' | 'wave'> = WaveFile> = T & {
  status: WaveFileStatus;
  releaseRequest?: ConfigRelease;
};

/**
 * The status of each file from its `WAVE_FILE` release requests (FDPG-30): released if a request was released
 * (retired once a later release of the same wave exists), pending while one waits, sent back if the latest was sent
 * back, else a draft. `files` are the files of one data source; `requests` its wave-file requests.
 */
export const withWaveFileStatus = <T extends Pick<WaveFile, '_id' | 'wave'>>(
  files: T[],
  requests: ConfigRelease[],
): WaveFileWithStatus<T>[] => {
  const byTarget = new Map<string, ConfigRelease[]>();
  for (const request of requests) {
    byTarget.set(request.targetId, [...(byTarget.get(request.targetId) ?? []), request]);
  }
  const releasedAt = (request: ConfigRelease) => new Date(request.decidedAt ?? request.requestedAt).getTime();
  const latestRelease = new Map<string | null, { fileId: string; at: number }>();
  for (const file of files) {
    const release = (byTarget.get(String(file._id)) ?? []).find(
      (request) => request.status === ConfigReleaseStatus.Released,
    );
    if (!release) {
      continue;
    }
    const current = latestRelease.get(file.wave ?? null);
    if (!current || releasedAt(release) > current.at) {
      latestRelease.set(file.wave ?? null, { fileId: String(file._id), at: releasedAt(release) });
    }
  }

  return files.map((file) => {
    const own = [...(byTarget.get(String(file._id)) ?? [])].sort(
      (a, b) => new Date(a.requestedAt).getTime() - new Date(b.requestedAt).getTime(),
    );
    const latest = own[own.length - 1];
    let status: WaveFileStatus;
    if (own.some((request) => request.status === ConfigReleaseStatus.Released)) {
      status =
        latestRelease.get(file.wave ?? null)?.fileId === String(file._id)
          ? WaveFileStatus.Released
          : WaveFileStatus.Retired;
    } else if (own.some((request) => request.status === ConfigReleaseStatus.Pending)) {
      status = WaveFileStatus.Pending;
    } else if (latest?.status === ConfigReleaseStatus.SentBack) {
      status = WaveFileStatus.SentBack;
    } else {
      status = WaveFileStatus.Draft;
    }
    return { ...file, status, releaseRequest: latest };
  });
};
