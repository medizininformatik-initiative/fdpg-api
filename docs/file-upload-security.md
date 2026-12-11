# File upload security

This document describes how the API inspects uploaded file content, scans it for malware, what it
records, and what each check does and does not establish. It is the detailed reference behind the
`File upload security` section of the [README](../README.md).

Two checks run on every upload, in this order: the declared-type check described first, and then
the malware scan described under [Malware scanning](#malware-scanning).

## Scope and current behaviour

Every upload is inspected with magic-byte detection (`file-type`), and the detected media type is
compared with the media type declared by the client. Where the signature settles nothing, a content
probe looks inside the file.

What happens to a file whose content contradicts its declared type is set by one environment
variable, `UPLOAD_TYPE_CHECK_MODE`:

- `observe`, the default: the contradiction is **logged** and the file is written as before. This is
  what every upload path does today, as the Phase 1 rules require for the paths MII uses.
- `enforce`: the file is **refused** with `400-021` (`UploadContentTypeMismatch`) and not written.

Any value other than `enforce`, in any letter case, observes, so a typo can never make an upload path
start refusing files. Changing it needs a restart, not a release.

**`enforce` applies to every upload path at once.** There is no per-path setting, so switching it on
makes the MII uploads refuse as well. That is deliberate: refusing on those paths is a
decision, not a configuration detail, and the one-time scan of past uploads is the intended use. The
earlier `UPLOAD_ALLOW_LEGACY_ENFORCE` guard is gone, because with a single mode it had nothing left
to guard. A new upload path that must refuse while the rest observe will add its own decision when
it lands; the `purpose` passed to `StorageService.uploadFile` is where that attaches.

Two things hold in either mode. A detector failure never blocks an upload: it is logged and the file
is written. And a `match` verdict means only that the bytes carry the signature the declared type
implies — it says nothing about whether the file is safe or free of malicious content. Detection is
not malware scanning and must not be read as a safety guarantee.

Detection reads only the first 4100 bytes of a file, which is enough for every signature it relies
on, and it never copies the whole buffer to do so.

## Supported formats

Each upload has a purpose, and the purpose picks one of three lists, all in
`src/shared/constants/upload-types.ts`. They are the lists the routes accepted before content
detection existed; nothing was narrowed or widened.

- **All supported types**, 34 media types: JSON, ZIP, the legacy Office types
  (`application/msword`, `application/msexcel`, `application/mspowerpoint`) and the three OOXML
  types, PDF, PostScript, RTF (two spellings), the seven OpenDocument types, XML (two spellings),
  LaTeX, BMP (three spellings), JPEG, PNG, SVG, TIFF, GIF, plain text, rich text, HEIF and HEIC.
  Used by the direct proposal uploads (appendices, ethics vote, project logo), the contract
  uploads, the manually uploaded cohort, and the alert banner logo.
- **Images**: JPEG, PNG, BMP, SVG, TIFF, GIF, HEIC, HEIF. Used by the report uploads.
- **PDF**. The proposal PDF, which the API renders itself.

The full list is frozen rather than derived from `SupportedMimetype`, so adding a type to that enum
(as `text/csv` was added, for the probe) widens no route.

Every upload route is limited to 24 MB (`MAX_UPLOAD_BYTES`). The Kubernetes ingress accepts 25 MB,
so the API's own limit strikes first and the client receives the API's error rather than the ingress
error page. `UPLOAD_MAX_FILE_SIZE` overrides the code default per environment; it is the one limit,
applied by the route interceptors, by the 413 filter and again at the malware scan gate below the
routes, and it must stay strictly below the scanner daemon's `StreamMaxLength`.

Which types the new upload paths of the configurable data sources should accept, and the
alternatives the workshops proposed for today's routes, are recorded as open questions in the
development-infrastructure repository, not in code.

## Where the checks run

Every upload route builds its interceptor from the lists of the purposes it serves, so the declared
type and the size are checked before the body is read. The content checks need the whole file and
therefore run once the purpose is known.

Most uploads become objects in a bucket, and for those the check sits on the storage path. The
alert banner logo does not: it is base64-encoded into the alert configuration document and never
reaches a bucket. Its check is applied where the file is consumed instead. Anything added later
that keeps a file outside storage has to do the same, which is why the check is a function of its
own (`checkUpload`) rather than a private method of the storage service.

A refusal fails the whole request, including on a route that takes several files at once. Report
uploads settle their files rather than awaiting them, so a rejected upload would otherwise be left
out of the report without a word to the caller, and the same file would still be handed to the
public bucket, which only logs what it detects. `rethrowUploadRejection` re-throws both refusals,
this one and the malware scan's, and leaves every other rejection to the existing tolerance. Files
accepted alongside a refused one are already written by then and no report references them
afterwards, so they stay in the bucket unreferenced.

## Storage paths and declared-MIME validation

Both storage paths are instrumented, in each case immediately before the object is written. They
differ in where the declared mime type is validated:

- **`StorageService.uploadFile`** (private bucket) validates the declared mime type itself, against
  the list of the upload's purpose. Without a purpose — files the API generated, and the few call
  sites that have no use case of their own — it validates against the full list and only logs.
- **`PublicStorageService.uploadFile`** (public bucket) performs **no declared-mime validation of
  its own**. It relies on its callers to have validated already, which today means the Multer file
  filter configured through `createMulterOptions` and applied at the upload controllers.

The route-level Multer filter accepts what any of the route's purposes accepts, because the body
field naming the purpose is not reliably available while the file is being read. On every route
that exists today the purposes of one route share a list, so the two checks agree.

## Content probes

Magic bytes cannot separate the ZIP-based office formats from one another, and CSV, TXT and JSON
have no signature at all. Where the verdict is inconclusive, a probe reads the file:

- XLSX, DOCX and PPTX — the container is opened and the main part looked for (`xl/workbook.xml`,
  `word/document.xml`, `ppt/presentation.xml`).
- OpenDocument — the `mimetype` entry is compared with the declared type.
- CSV — the first lines are checked for a consistent column count under a single delimiter.
- JSON — the file is parsed.
- TXT — the bytes are checked for valid UTF-8 and for NUL bytes.

A probe contradicts a declared type only on positive evidence. Where it cannot tell — a container it
cannot open, text in an encoding other than UTF-8, a file above the probe size limit — it reports
nothing and the upload proceeds. **No file is ever refused for being undetectable.**

The probes use `jszip`, which the project already depends on. They add no new dependency.

## Verdicts and logging

- `match` - the detected type equals the declared type. Not logged.
- `alias` - the detected type is a recognised variation of the declared type. Logged at `debug`.
- `mismatch` - the detected type contradicts the declared type. Logged at `warn`. The upload
  proceeds in `observe` mode and is refused in `enforce` mode.
- `inconclusive` - no type could be established. Logged at `debug`.

**`alias`** covers cases where the two names describe the same bytes. For example a file declared
`text/rtf` is detected as `application/rtf`, and a legacy `.doc` is detected as the OLE Compound
File container `application/x-cfb`. The alias map is deliberately narrow and each entry is
documented in `src/shared/utils/detect-content-type.util.ts`.

**`inconclusive`** covers everything the detector cannot resolve: files with no magic bytes at all
(plain text, JSON, LaTeX), a file truncated before its signature completes, an empty body, a non-buffer body,
and an OOXML or ODF file that identified itself only as a plain ZIP. A bare ZIP result is deliberately treated as
inconclusive rather than as an alias, so that ZIP detection alone can never promote a file to a
valid Office or OpenDocument document.

### Detector failures

A detector failure is distinct from an ordinary mismatch. It means the detector could not run at
all: the ESM loader could not load `file-type`, or the detector threw unexpectedly.

Such a result is recorded as `inconclusive` with `detectionFailed: true`, logged at **warning**
level, and **the upload proceeds**. There is no configuration switch for this behaviour. A detector
failure is never reported as a successful match.

## Log fields and privacy

Two events carry these entries: `file-content-type-detection` for every detection result, and
`file-upload-check` for the decision taken on it. Search either one to follow an upload.

Each logged entry carries:

- the storage object key (`blobName`)
- the declared mime type and the detected mime type
- the detected extension and the filename extension
- the file size
- the verdict and the `detectionFailed` flag
- the source: `upload` (a multipart upload from a client), `generated` (a file the API produced
  itself, such as a rendered PDF) or `copy`

Log entries contain **no file contents, no raw bytes or hex, no original filenames and no user
identifiers**. The filename extension is included only when it is short and purely alphanumeric, so
that no part of a user-supplied filename can reach the log through it.

The storage object key is **not anonymous**. It normally embeds business identifiers such as a
proposal ID, consistent with how it is already logged elsewhere in the service. It should be treated
as identifying context, not as an opaque token.

## Malware scanning

Every file a client uploads is streamed to ClamAV before anything is written. An infected file is
refused and not stored, on every path and in every configuration.

### Configuration

Six variables configure the scanner, plus the shared upload size limit. Names and defaults are the
contract with deployment tooling.

- `AV_ENABLED` (default `false`) - scanning stays off until an environment turns it on. With it
  off, nothing is refused and nothing is withheld; files are stored and recorded as not scanned.
- `AV_HOST` (default `clamav`) - the service name an API container on the same network resolves. An
  API run on the host reaches the published port as `127.0.0.1` and has to set this.
- `AV_PORT` (default `3310`) - the clamd TCP port.
- `AV_TIMEOUT_MS` (default `30000`) - the deadline for one complete scan exchange.
- `AV_FAIL_OPEN_PROPOSAL_UPLOADS` (default `true`) - what an unreachable scanner does to an upload a
  researcher or a reviewer makes against a proposal.
- `AV_FAIL_OPEN_CONFIGURATION_UPLOADS` (default `false`) - the same, for an upload that configures
  the platform.
- `UPLOAD_MAX_FILE_SIZE` - the one upload limit, described under
  [Supported formats](#supported-formats). It is applied again at the scan gate and must stay
  strictly below the daemon's `StreamMaxLength`.

Parsing is strict. Booleans accept only `true` and `false`, case-insensitively; integers only plain
decimal, range-checked. A value that is present but unusable fails startup naming the variable,
rather than falling back to the default. Changing any of them needs a restart, not a release.

At startup the resolved host, port, timeout and size limit are logged, together with one line
naming the active policy of each group. That line is the only record of which policy a running
instance is under.

### Where the gate sits

The gate is called inside `StorageService.uploadFile` and `PublicStorageService.uploadFile`, the
two narrowest points every path to the object store passes through, and it precedes the write. An
unscanned object therefore never exists, and the presigned URL issued inside the create-report
response cannot be minted for one.

The alert banner logo never reaches a bucket: it is base64-encoded into the alert configuration
document. It carries its own gate at the point where it is consumed, before the encoding, exactly
as its declared-type check does.

`storage-boundary.spec.ts` keeps both shapes honest. It asserts that object writes appear only in
the two storage services, that each one scans before it writes, and that any other file reading the
bytes of an uploaded file scans as well. The patterns are textual and deliberately
over-approximate: a green result means no known shape is left unguarded, not that every ingestion
path is proven scanned.

### The outage rule, per group of uploads

Every upload purpose belongs to one of two groups, and the group of the purpose is the only thing
that decides what an unreachable scanner does. The mapping is `UPLOAD_PATH_GROUP` in
`src/shared/constants/upload-path-group.ts`, an exhaustive record: a purpose added later fails to
compile until its group is chosen. The group is chosen deliberately for each purpose, and being a
proposal upload does not by itself earn the fail-open treatment: the listed proposal uploads have
it because MII already relies on those paths.

- **Proposal uploads** - the appendices, the ethics vote, the project logo, the contract uploads,
  the cohort file and the report attachments. While the scanner is
  unreachable the operation completes, the copy into the public bucket included, and each file is
  recorded as not scanned.
- **Configuration uploads** - uploads that configure the platform itself; the alert banner logo is
  today the group's only member. While the scanner is
  unreachable the upload is refused with `503-001`; whatever the request was saving otherwise stays
  saved.

Bytes promoted between buckets carry no purpose and count as a proposal upload, because the upload
that admitted them was one.

Three things hold whatever the group says. An infected file is always refused. A scan that returns
no usable result at all is refused as firmly as an infection, and counted separately, because
nothing was detected. And with `AV_ENABLED=false` no path is refused and no file is withheld.

### What is recorded when a file is kept unscanned

A file stored without a completed scan is marked in two places, so a later scan can find it without
reading every object:

- on the stored object, as the user metadata key `unscanned`, alongside the content type;
- on the `Upload` sub-document of the proposal, as the optional field `unscanned`.

Both are set only when the file was kept without a completed clean verdict, which happens when the
scanner could not be reached on a fail-open path, and when scanning is switched off. Absence
therefore does not prove a file was scanned: nothing is back-filled, and files stored before this
existed carry no marker either.

The sub-document field is not exposed in any API response. On the public bucket the object
metadata is returned as a response header, as all object metadata there is, so the marker is
visible to anyone holding the URL.

Promotion between buckets re-reads and re-scans the bytes, so it re-evaluates the marker on the
object it writes rather than carrying the source object's marker across.

An unscanned acceptance also emits a warning and increments
`antivirus_unscanned_acceptances_total`. That counter is the only signal that an outage was
survived rather than refused, so it has to be scraped wherever telemetry is on.

### Files the API generates itself

The proposal PDF and the feasibility-query export are built by the API, not sent by a client, and
are not scanned. `getContentTypeSource` already tells them apart by the absence of a Multer
`fieldname`, and the gate is skipped for that source. Those uploads also happen after the HTTP
response has gone out, where a refusal would have no caller: under a fail-closed policy a scanner
outage would silently cost proposals their generated PDF. They carry no unscanned marker, because
the gate never applied to them.

### Error contract

Upload failures use the project's existing `errors[]` envelope. Four codes sit alongside the
content-type code `400-021`:

- `422-001` `VirusDetected` - the file is infected, or the scan produced no usable result.
- `503-001` `VirusScannerUnavailable` - the scan could not be completed on a path that refuses in
  that case. The message is exactly `Antivirus scan service unavailable`, which monitoring matches
  as a string.
- `413-001` `FileTooLarge` - over `UPLOAD_MAX_FILE_SIZE`. Enforced at the gate regardless of
  `AV_ENABLED`, and by the body parser before any handler runs.
- `500-001` `InternalUploadError` - the file content could not be read at all.

Upload routes had only ever returned `400-xxx`, so these are additive. No response body carries the
signature name, the raw daemon reply, the scanner host or port, or exception text; those go to the
log only.

### Metrics

- `antivirus_scan_outcomes_total`, labelled by outcome: `clean`, `infected`, `unknown_result`,
  `scanner_failure`, `unreadable`, `disabled`, `rejected_oversize`.
- `antivirus_unscanned_acceptances_total`.
- `antivirus_daemon_size_limit_total`, for scans in which the daemon did not read the whole stream.
  A `StreamMaxLength` below `UPLOAD_MAX_FILE_SIZE` is the usual cause; any non-zero value means
  that invariant is already violated in the environment.

### Limitations of the scan

- **No quarantine.** A refused file is released from memory and never written. The log line and the
  counters are the only record; there is no copy to inspect afterwards.
- **One refused file fails the whole request.** On a multi-file report route the files accepted
  alongside it are already written by then, and no report references them afterwards, so they stay
  in the bucket unreferenced.
- **The daemon's stream limit cannot be read.** The clamd protocol exposes no command for it, so a
  `StreamMaxLength` below `UPLOAD_MAX_FILE_SIZE` is detected only on the first upload large enough
  to trigger it.
- **An unscanned file can reach the public bucket.** During an outage a report attachment of a
  registering form becomes anonymously readable before it has been scanned. The marker above is the
  compensating record.

## The copy path

Promotion from the private bucket to the public bucket is a read, a scan and a write, not a
server-side `copyObject`. Both branches of `copyToPublicBucketWithName` behave the same, whether or
not `S3_PUBLIC_*` is configured, so the bytes are in memory at that point and are inspected there
as well. The detection entry carries the `copy` source.

Promotion is therefore no longer a blind spot: an object written to a bucket outside the normal
upload flow, or ingested before this detection existed, is inspected when it is promoted.

A copy is still **never refused** on a content-type verdict, in either mode. The refusal applies to
a file arriving from a client, where there is a caller to answer and a declared type the client
chose; bytes already held have neither. The malware scan does refuse on this path: an infected
object is never promoted. Promotion carries no upload purpose, so for the outage rule it counts as
a proposal upload, like the upload that admitted the bytes in the first place.

## Runtime and smoke check

`file-type` is ESM-only, while this API compiles to CommonJS, so it is loaded through `load-esm`
rather than a direct dynamic import.

The Jest unit tests mock the ESM loader, because the CommonJS Jest runtime cannot load ESM without
`--experimental-vm-modules`, and the test runner configuration is deliberately left untouched. A
passing unit test therefore does not prove that the real loader works.

The real loader is checked separately, against the actually installed dependency:

```
node scripts/content-type-detection-smoke.js
```

The script exercises the real `load-esm` + `file-type` path with valid, mismatched, aliased,
undetectable, truncated, empty and non-buffer inputs, plus a simulated loader failure, and exits
non-zero if any check fails.

## Limitations

- **Undetectable types.** Detection is signature-based. Plain text, JSON, LaTeX, CSV and SVG without
  an XML declaration have no magic bytes and are always `inconclusive`. This is the normal outcome
  for several accepted types, not an error. Where a probe exists it supplies the missing evidence;
  where none does, the file is accepted.
- **Header-only.** Only the first 4100 bytes are read. Detection says nothing about the remainder of
  a file.
- **OLE / CFB ambiguity.** Legacy `.doc`, `.xls` and `.ppt` files are all OLE Compound File
  containers and are detected as `application/x-cfb`. The format cannot distinguish them, so all
  three legacy mime types accept that detection. A `.xls` declared as `application/msword` is
  reported as an `alias`, not as a mismatch.
- **SVG / XML ambiguity.** There is no SVG detector. An SVG with an XML declaration is detected as
  `application/xml`, which is correct but weak: it confirms only that the file is XML, not that it
  is SVG.
- **Bare ZIP results for OOXML / ODF.** Detection of an Office or OpenDocument file depends on the
  container's first entry (`[Content_Types].xml`, or the ODF `mimetype` entry). That is the
  convention but is not guaranteed by a producer. When it does not hold, only `application/zip` is
  detected and the verdict is `inconclusive`.
- **HEIF / HEIC.** The two names describe one container family and accept each other, along with the
  `-sequence` brands, so they cannot be told apart by this check.
- **Alias mappings are tied to the pinned `file-type` version.** The alias targets are restricted to
  media types the pinned version can actually emit. Upgrading `file-type` can change which types it
  emits, which may turn a previously aliased pair into a `mismatch` or vice versa. Re-check the
  alias map, the unit tests and the smoke check whenever the pinned version changes.
- **`application/msexcel` can never be confirmed.** It is not a registered media type, so no
  detector emits it. A file declared with it is detected as the OLE container `application/x-cfb`
  and accepted as an alias.
- **The probe size limit.** Files above 10 MB are not parsed. The probe reports nothing and the file
  is accepted on the strength of the other checks.
- **UTF-16 text.** A text or delimited file in UTF-16 holds a NUL beside every ASCII character,
  which is also what binary content looks like. A byte-order mark identifies it and the probe
  reports nothing rather than contradicting the declared type. UTF-16 without a mark cannot be told
  from binary and is reported as a contradiction, which refuses it in `enforce` mode.
- **No CSV route yet.** The CSV probe runs only for a file declared `text/csv`, which none of
  today's routes accepts. It is there for the data-source uploads that will.
- **No macro check.** A macro-enabled workbook carries the same signature and main part as a plain
  one, and nothing looks for the macro project. Refusing macros is proposed for the template
  uploads and waits for those routes.
- **Buffering before refusal.** The content checks run after the file is in memory, bounded by the
  route limit.
- **No refusal on the copy path.** Promotion to the public bucket is inspected and logged but never
  refused on a content-type verdict, whatever the mode.

## Dependencies and licences

Detection and the probes add no copyleft dependency:

- `file-type` 21.3.2 — MIT.
- `load-esm` 1.0.3 — MIT.
- What `file-type` brings with it: `strtok3` 10.6.2, `token-types` 6.1.1, `uint8array-extras` 1.5.0,
  `@tokenizer/inflate` 0.4.1 and `@tokenizer/token` 0.3.0 — all MIT. `@tokenizer/inflate` also pulls
  `debug`, which the API already depends on.
- `jszip` 3.10.1 — already a direct dependency of the API, dual licensed `MIT OR GPL-3.0-or-later`;
  used here under MIT.

The non-functional requirement asks for Apache 2.0. MIT is permissive and compatible with it; the
difference is recorded here so it is raised at review rather than at acceptance.
