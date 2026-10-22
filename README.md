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
