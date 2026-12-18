# FDPG API

NestJS REST API behind the FDPG portal. It owns proposal data and its workflow, users and
locations, document storage in S3/MinIO, PDF generation through the PDF service, and e-mail
notifications. Requests are authenticated with Keycloak-issued JWTs; data is persisted in MongoDB.

## Prerequisites

- Node.js 22 or newer (`.nvmrc` pins `22`, `package.json` requires `>=22`).
- Yarn. `.yarnrc.yml` sets `nodeLinker: node-modules`.
- Docker, for the local service dependencies and for the integration tests.

## Installation

```bash
yarn install
```

## Local dependencies

`docker-compose.yaml` brings up everything the API talks to locally:

```bash
docker compose up -d
```

This starts MinIO (S3 API on port 9000, console on 9001), MongoDB on 27017, and the observability
trio Prometheus (9090), Loki (3100) and Grafana (3099).

The API expects its buckets to exist already. After MinIO is up and the S3 credentials are in
place, create them:

```bash
./setup-dev-buckets.sh
```

The script creates the private document bucket and the public-read bucket named in the environment
files.

## Configuration

Configuration is loaded from `.env.local` first and then `.env`. `.env` is committed and holds
non-secret defaults; `.env.local` is not committed and is where secrets belong.

The committed `.env` marks the values that must be supplied locally: `MONGO_CONNECTION_STRING`,
`KEYCLOAK_CLIENT_SECRET`, `KEYCLOAK_CLIENT_FOR_FEASIBILITY_SECRET`, `SENDINBLUE_API_KEY`,
`S3_ACCESSKEY`, `S3_SECRETKEY`, `S3_PUBLIC_ACCESSKEY` and `S3_PUBLIC_SECRETKEY`. Everything else -
hosts for Keycloak, the PDF service and the portal, bucket names, cache durations and the e-mail
suppression switches - has a working default in `.env`. The one exception is the ACPT plugin: the
four `FDPG_ACPT_*` variables are empty in `.env`. Without them the API starts, logs a warning, and
the ACPT sync does not work.

`NFDI4HEALTH_REQUEST_LINK_PREFIXES` lists the addresses that the Health Study Hub sync accepts as
a record's request link (FDPG-26). The sync fetches only the Hub records whose link starts with one
of them. Separate several addresses with commas, for example
`https://antrag.forschen-fuer-gesundheit.de/,https://antrag.example.org/apply/`. Each address must
start with `https://` or `http://` and a host name. The value is a prefix and is matched as written,
so end it with `/` unless a longer match is wanted. A missing or blank value means
`https://antrag.forschen-fuer-gesundheit.de/`, the only address accepted before FDPG-26. An empty
entry, a space or an invalid address stops the API at startup with an error naming the variable.
Removing an address has a consequence: the next complete sync marks the records that use it as
withdrawn.

`ENV` selects the runtime profile. Any value other than `production` enables Swagger UI and
Mongoose query debugging. `MONGOOSE_DEBUG=false` turns the query debugging off.

## File upload security

Two independent checks run over every uploaded file. Both are described in full in
[`docs/file-upload-security.md`](docs/file-upload-security.md).

### Content type check

The API reads the first 4100 bytes of an upload, works out what the file actually is, and compares
that with the type the client declared. Where the signature settles nothing, a content probe looks
inside the file.

What a contradiction costs is decided per upload path. `UPLOAD_PATH_RULES` in
`src/shared/constants/upload-path-group.ts` gives every upload purpose one of two rules:

- `BY_MODE` - `UPLOAD_TYPE_CHECK_MODE` decides. With `observe`, the default, the contradiction is
  logged and the file is stored as before. With `enforce`, the file is refused with `400-021`
  (`UploadContentTypeMismatch`) and not written.
- `REFUSE` - the file is always refused with `400-021`, whatever `UPLOAD_TYPE_CHECK_MODE` says.

Every path from before Phase 1 and the data dictionary's wave file follow `BY_MODE`. The Method A
template of a data source and the researcher's marked template follow `REFUSE`. Any mode other than
`enforce`, in any letter case, observes, so a typo can never make a `BY_MODE` path start refusing
files. A detector failure never blocks an upload, and a passing check says only that the bytes carry
the signature the declared type implies - it is not a safety guarantee.

The detector is loaded through `load-esm`, which the unit tests mock. A smoke script exercises the
real loader against the installed dependency:

```bash
node scripts/content-type-detection-smoke.js
```

### Malware scanning

With scanning on, every file a client uploads is streamed to ClamAV before anything is written. An
infected file is refused and not stored, on every path, whatever the fail-open settings say. Six
variables configure the scanner, plus the shared upload size limit; the names and defaults are the
contract with deployment tooling. The two fail-open variables each cover one group of upload paths,
and `UPLOAD_PATH_RULES` assigns every upload purpose to its group.

- `AV_ENABLED` (default `false`) - scanning stays off until an environment turns it on. With it
  off, files are stored and recorded as not scanned.
- `AV_HOST` (default `clamav`) - depends on where the API runs, not on where ClamAV runs. An API in
  a container on the Compose network resolves the service name; an API on the host reaches the
  published port as `127.0.0.1`.
- `AV_PORT` (default `3310`) - the clamd TCP port.
- `AV_TIMEOUT_MS` (default `30000`) - the deadline for one complete scan exchange.
- `AV_FAIL_OPEN_PROPOSAL_UPLOADS` (default `true`) - what an unreachable scanner does to the upload
  paths from before Phase 1: the proposal and contract uploads, the report attachments and the alert
  banner logo. Kept, and recorded as not scanned.
- `AV_FAIL_OPEN_CONFIGURATION_UPLOADS` (default `false`) - the same for the upload paths Phase 1
  added: the wave file, the Method A template and the researcher's marked template. Refused with
  `503-001`.
- `UPLOAD_MAX_FILE_SIZE` (default `24000000`) - applied again at the scan gate, and must stay
  strictly below the daemon's `StreamMaxLength`.

Parsing is strict. Booleans accept only `true` and `false`, case-insensitively, and integers only
plain decimal. A value that is present but unusable fails startup naming the variable rather than
falling back to the default. Changing any of them needs a restart, not a release.

## Running the API

```bash
yarn start        # one-off start
yarn start:dev    # watch mode
yarn start:debug  # watch mode with the Node inspector
```

The server listens on port **3000**, mounts everything under the global prefix `/api`, and uses URI
versioning (`/api/v1/...`).

## API documentation

With the API running and `ENV` set to anything other than `production`, Swagger UI is available at:

```
http://localhost:3000/api/swagger-ui
```

It is configured for the Keycloak authorization-code flow using the public client in `OAUTH2_CLIENT`;
leave the client secret empty when authorizing.

## Build

```bash
yarn build       # clears dist/ and compiles with the Nest CLI
yarn start:prod  # runs the compiled build: node dist/main
```

## Tests

```bash
yarn test       # unit tests
yarn test:e2e   # integration and e2e tests (needs Docker)
yarn test:all   # both of the above, then a merged coverage report
```

`yarn test` runs every `*.spec.ts` through `jest.config.js`. Coverage is collected on every run and
written to `reports/coverage-unit/`, with JUnit results in `reports/junit-unit.xml`.

`yarn test:e2e` uses `test/jest-e2e.json` and matches both `*.e2e-spec.ts` and `*.int-spec.ts`. The
integration specs start a real MongoDB through Testcontainers, so **Docker must be running**; they
are executed serially (`--runInBand`). Coverage lands in `reports/coverage-e2e/`.

One integration spec is left out of `yarn test:e2e`: `clamav-daemon.int-spec.ts` talks to a real
ClamAV daemon (`clamav/clamav:1.4.6`, started through Testcontainers). Run it on its own:

```bash
yarn test:int
```

`yarn test:all` chains `test:cov`, `test:e2e` and `test:merge-coverage`, combining both coverage
sets into `reports/coverage/`. This is what the CI pipeline runs.

## Code style

```bash
yarn lint    # ESLint over src, apps, libs and test, applying fixes
yarn format  # Prettier over src and test
```

## Known limitations

These apply to the Phase 1 delivery A build (December 2026).

- Upload scanning is off unless an environment sets `AV_ENABLED=true` (see "Malware scanning").
  With it off, files are stored and recorded as not scanned.
- Pictures in the guide page, in a data source's notes and in the template guidance must be PNG,
  JPEG or SVG, at most 2 MB. The type is read from the file's content, not from its name. SVG is
  accepted and sanitized: before it is stored, its script, event handlers, external references and
  active styles are removed, and every picture is served with a sandboxing
  Content-Security-Policy. Uploads are still not scanned (`AV_ENABLED=false`).
- Pictures are not printed in the PDF. The PDF shows the confirmed final-check statements, not the
  guide page or the notes.
- A picture that is uploaded but never saved into a guide draft, notes or guidance stays in storage
  and in the `text-images` collection. Nothing removes it.
- PDFs are rendered by `fdpg-pdf-service` from the print application of `fdpg-webapp`. For a
  configured application the API sends the data source's own part, the data holders asked and the
  statements per data source. A PDF shows them only after the print application that the PDF
  service uses has been rebuilt from the matching `fdpg-webapp` revision.
- The data-holder choice (`dataHolderIds` on a configured part of an application) applies only to
  a data source with more than one data holder. For a data source with one data holder the API
  stores nothing. An absent choice means "All data holders".
- MII and old DIfE applications have no guide page (page 2) and no final check (page 9), and no
  setting adds these pages for them. Only applications to configured data sources get them.
