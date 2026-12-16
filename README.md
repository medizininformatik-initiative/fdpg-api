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
suppression switches - has a working default in `.env`.

`ENV` selects the runtime profile. Any value other than `production` enables Swagger UI and
Mongoose query debugging.

## File upload security

Two independent checks run over every uploaded file. Both are described in full in
[`docs/file-upload-security.md`](docs/file-upload-security.md).

### Content type check

The API reads the first 4100 bytes of an upload, works out what the file actually is, and compares
that with the type the client declared. Where the signature settles nothing, a content probe looks
inside the file. `UPLOAD_TYPE_CHECK_MODE` decides what a contradiction costs:

- `observe`, the default - the contradiction is logged and the file is stored as before.
- `enforce` - the file is refused with `400-021` (`UploadContentTypeMismatch`) and not written.

Any other value, in any letter case, observes, so a typo can never make an upload path start
refusing files. The mode applies to **every upload path at once**; there is no per-path setting. A
detector failure never blocks an upload, and a passing check says only that the bytes carry the
signature the declared type implies - it is not a safety guarantee.

The detector is loaded through `load-esm`, which the unit tests mock. A smoke script exercises the
real loader against the installed dependency:

```bash
node scripts/content-type-detection-smoke.js
```

### Malware scanning

Every file a client uploads is streamed to ClamAV before anything is written. An infected file is
refused and not stored, on every path and in every configuration. Six variables configure the
scanner, plus the shared upload size limit; the names and defaults are the contract with deployment
tooling.

- `AV_ENABLED` (default `false`) - scanning stays off until an environment turns it on. With it
  off, files are stored and recorded as not scanned.
- `AV_HOST` (default `clamav`) - depends on where the API runs, not on where ClamAV runs. An API in
  a container on the Compose network resolves the service name; an API on the host reaches the
  published port as `127.0.0.1`.
- `AV_PORT` (default `3310`) - the clamd TCP port.
- `AV_TIMEOUT_MS` (default `30000`) - the deadline for one complete scan exchange.
- `AV_FAIL_OPEN_PROPOSAL_UPLOADS` (default `true`) - what an unreachable scanner does to an upload
  made against a proposal. Kept, and recorded as not scanned.
- `AV_FAIL_OPEN_CONFIGURATION_UPLOADS` (default `false`) - the same for an upload that configures
  the platform. Refused.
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

`yarn test:all` chains `test:cov`, `test:e2e` and `test:merge-coverage`, combining both coverage
sets into `reports/coverage/`. This is what the CI pipeline runs.

## Code style

```bash
yarn lint    # ESLint over src, apps, libs and test, applying fixes
yarn format  # Prettier over src and test
```
