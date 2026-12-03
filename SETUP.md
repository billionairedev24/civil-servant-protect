# Setup

Everything needed to run Civil Servant Protect locally and test it.

If you only want to *see* the product, skip to [DEMO.md](./DEMO.md) —
the demo runs in mock integrations mode by default and needs no real
service. This file is for working on it.

The system as built: a Spring Boot API (Java 25, Maven, Flyway
migrations that run on start), frontends in this repo, Postgres as
the backing service, and the embedded Spring Authorization Server
for console sign-in. **Keycloak is removed** — do not install it,
start it, or document it as a required service. Redis and MinIO
still exist in `docker-compose.yml` but are profile-gated: Redis is
only needed for the backend integration tests, MinIO only for the
S3 evidence store. There are no hard-coded demo accounts. Member
one-time codes go to the phone on record (in mock mode, to the mock
outbox).

---

## What you need

| | Version | Why |
|---|---|---|
| **JDK** | 25 | The API targets Java 25. `--release 25` is set in the pom, so 21 will not compile it. |
| **Maven** | 3.9+ | The API build. |
| **Node** | 22+ | The frontends. |
| **Docker + Compose** | any current | Postgres. Redis and MinIO are profile-gated (see §1). |

Check the versions you have before starting; a missing or wrong
major version is the commonest reason a first run fails.

```bash
java -version    # must say 25
mvn -v
node -v
docker compose version
```

**No JDK 25?** Temurin publishes builds at
[adoptium.net](https://adoptium.net/temurin/releases/?version=25), or
`sdk install java 25-tem` with SDKMAN.

## 1. Bring up Postgres

```bash
docker compose up -d
```

That starts Postgres 16 (`db` is the only service without a
profile, so plain `up` starts nothing else). Wait until it reports
healthy before starting the API:

```bash
docker compose ps
```

| | Port | Notes |
|---|---|---|
| Postgres | 5432 | app role `csp` / `csp`, databases `csp` and `csp_test`; bootstrap superuser is `postgres` |
| Redis | 6379 | profile-gated (`docker compose --profile redis up -d`) — only for `make test-api`; no persistence |
| MinIO | 9000 | profile-gated (`docker compose --profile s3 up -d`) — only for the S3 evidence store |

If you brought the stack up from an older checkout, an existing
volume may hold an older schema: recreate the volume before
concluding anything is broken
(`docker compose down -v && docker compose up -d`).

## 2. Run the API

```bash
cd api

JWT_SECRET=<a-secret-of-at-least-32-chars> \
mvn spring-boot:run -Dspring-boot.run.profiles=seed
```

Flyway migrates on start. The `seed` profile then writes the demo
data. **Drop `seed` after the first run** unless you want the
database rewritten — it truncates and re-inserts every time.

Check it:

```bash
curl -s localhost:8080/actuator/health
# {"groups":["liveness","readiness"],"status":"UP"}
```

API docs are at http://localhost:8080/swagger-ui.html.

**The application must not connect as a superuser.** Postgres does
not apply row-level security to a superuser or to a role with
`BYPASSRLS` — the policies are not consulted at all, so every
protection in this schema stops applying without an error anywhere.
`postgres` bootstraps the cluster and `csp` is an ordinary role
that owns its databases (`deploy/local/init-db.sql`, which compose
mounts and CI runs).

**Integrations mode is mock by default** (`INTEGRATIONS_MODE=mock`).
In mock mode the IPPIS adapter reads the roster CSV, the NIN
verifier uses the roster's `nin_ref` values as its test table
(including the mismatch case), SMS goes to the mock outbox
(messages shown on screen and logged), and benefit payments are
written to a mock payout file. No real IPPIS, NIMC, SMS gateway, or
bank is contacted, and no real money moves. See §11 of the design
document for the real-vs-mock table. Do not point a local run at
real adapters without the OAGF/OHCSF agreement and the licensed
verification route behind them.

**One-time-code echo and a fixed code are local-only opt-ins, not
part of setup.** The options exist in the configuration
(`OTP_ECHO`, `OTP_FIXED_CODE`) with safe defaults (off / unset).
They are never committed, and the `prod` profile refuses to start
with either set — a fixed code hands every member record to anyone
who knows a phone number. In mock mode, read the code from the mock
outbox.

## 3. Run the frontends

```bash
npm install
npm run dev                  # against the API on localhost:8080
VITE_API_URL= npm run dev    # fixtures, no backend needed

# The console additionally needs the authorization server, or its sign-in
# button has nothing to go to. The embedded server runs inside the API, so the
# issuer is the API itself:
VITE_API_URL=http://localhost:8080 \
VITE_OIDC_ISSUER=http://localhost:8080 \
npm run dev
```

`VITE_API_URL` is the only switch, and **`.env.development` sets
it**, so `npm run dev` talks to the API by default. With the
variable unset, not one screen calls the backend. When the apps
are running on fixtures, every screen carries a "Demo data · no API
configured" badge in the corner, so the two can never be mistaken.

## Demo modes

| Mode | Command | When to use it |
|---|---|---|
| **Fixture-only demo** | `make demo` | Reviewing screens and copy; the [DEMO.md](./DEMO.md) script. No backend needed. |
| **Live dev** | `make dev-live` | Working on the API, the batch engine, or benefit cases. Frontend wired to the local API + Spring Authorization Server. |
| **Single-container bundle** | `make run-bundle` (local, on port 8080) or `make docker-bundle` (build the image) | Showing the demo on a machine with nothing installed. API + SPA + authorization server in one container, no separate Postgres. |

## 4. Sign in

**As a member** — no account, no password. Enter a NIN or service
number, confirm the matched record, and enter the one-time code
sent to the phone on record. In mock mode the code is in the mock
outbox. The session that follows is short-lived, bound to that one
member's record, and then expires. It does not survive a reload:
the member identifies again, which is the design, not a session
lost by accident.

**As a console user** — through the embedded Spring Authorization
Server (authorization code with PKCE), not by SMS. Console accounts
and their roles are configured through the environment — there are
no demo usernames or passwords in this repo, and none are listed
here. The console session does not survive a reload, by design:
the consoles run on shared secretariat machines, and one officer's
token must not outlive them at the desk.

| Role | Sees | Can |
|---|---|---|
| HR officer | Own MDA only | Review queue, assisted joining, exceptions, member lookup |
| Scheme admin | All MDAs | Tiers and scheme rules, batch and exception oversight, audit |
| Auditor | All MDAs | Read-only |
| Batch maker / checker | Per batch | Build *or* authorise a batch — never both for the same batch |

### Console accounts

The embedded authorization server has no built-in accounts.
Configure each account in the environment before starting the API
— one account per index, values from the secret store, never
committed:

```bash
CSP_AUTH_SERVER_CONSOLE_USERS_0_USERNAME=amina
CSP_AUTH_SERVER_CONSOLE_USERS_0_PASSWORD=<from-the-secret-store>
CSP_AUTH_SERVER_CONSOLE_USERS_0_SUBJECT=<subject-uuid-pinned-in-the-seed>
CSP_AUTH_SERVER_CONSOLE_USERS_0_FULL_NAME='Amina Bello'
CSP_AUTH_SERVER_CONSOLE_USERS_0_EMAIL=amina@education.gov.ng
CSP_AUTH_SERVER_CONSOLE_USERS_0_ROLE=sponsor_preparer
CSP_AUTH_SERVER_CONSOLE_USERS_0_SPONSOR_REF=CSP-114
mvn spring-boot:run -Dspring-boot.run.profiles=seed
```

The subject must match the seeded `users.oidc_subject` for that
officer or the sign-in lands on nobody. Add further accounts at
index 1, 2, … With none configured, console sign-in has no valid
sign-in.

To get a console token for curl: the authorization server offers
authorization code + PKCE only — there is no password grant to call
from a script. Sign in through the console in a browser, then copy
the access token from any console API request in the browser's
Network tab and use it as a Bearer token:

```bash
curl -s localhost:8080/v1/auth/session \
  -H "Authorization: Bearer $CONSOLE_TOKEN" | jq
```

## 5. Working the flows

- **Joining and consent:** the five-step flow (identify → resolve →
  verify → confirm and consent → enrol) is in the member surfaces.
  A consent record is created before any mandate exists.
- **Monthly batch:** build from the mandate register, authorise
  (maker–checker), submit the deduction file, then ingest the
  matching `remittance.csv` from `demo/fixtures/` and reconcile.
  A month posts only from the remittance file. Corrections go out
  as a reversal batch, never as an edit to the ledger.
- **Benefit cases:** notification → verification → decision →
  payment (mock payout file in demo mode) → record. The full trail
  is kept on the member's record.
- **Review queue:** name mismatches and members with no phone on
  record land in the HR console for a person to resolve, with the
  decision and its reason recorded. The queue exists as API
  endpoints (`GET /sponsors/{sponsorId}/joining/reviews`,
  `POST .../reviews/{profileId}/resolve`); no console screen
  surfaces it yet.

### The replay log

Every call to an external system is written to
`integration_calls` **before** it is attempted and completed
afterwards. If the process dies mid-call the row survives as
`attempting`, which is the honest state: we asked, and we do not
know what happened.

```bash
# What is stuck, for somebody to work through. Operations only.
curl -s localhost:8080/v1/operations/integration-calls/stuck \
  -H "Authorization: Bearer $OPS_TOKEN" | jq
```

There is no replay button. Replaying a payout is a decision with a
bank statement behind it, and the case reference is the
idempotency key, so calling the operation again is refused rather
than duplicated. Phone numbers are stored masked, account numbers
truncated to the last four, and a NIN or a one-time code is never
written to this table.

### The signed roll file

Every schedule load ends by writing down what the payroll sent and
what the scheme took, as one plain text file with a detached
OpenPGP signature beside it. Without a configured key the signing
key is generated at startup and lost when the process exits, so
signatures from an earlier run stop verifying after a restart —
fine on a laptop, refused under the `prod` profile. A real key
belongs in Vault, not in a values file
(`ROLL_FILE_SIGNING_KEY`, `ROLL_FILE_PASSPHRASE`).

### Evidence

Benefit-case documents do not come through the API as bytes. The
client asks where to put a file, PUTs it there itself, and then
confirms — the same three steps whether the store is a bucket or a
directory on the laptop. Locally this writes to a directory
(`csp.evidence.root`, default `./var/evidence`), refused outright
under the `prod` profile. For the real thing, any S3-compatible
store (`EVIDENCE_MODE=s3`, `EVIDENCE_ENDPOINT`,
`EVIDENCE_BUCKET`, `EVIDENCE_ACCESS_KEY`,
`EVIDENCE_SECRET_KEY`; MinIO via `docker compose --profile s3 up
-d`).

## Testing

```bash
# API — needs Postgres and Redis up (make services-test-up)
cd api && mvn verify

# Frontends
npm test             # CSV, smoke, rails, layout, accessibility
npm run test:rails   # the collection rails (being replaced when the rails are removed)
npm run test:layout  # every route at five widths
npm run a11y

# Helm chart, without installing Helm
python3 deploy/helm/check-templates.py
```

The API tests use `csp_test`, which compose creates alongside
`csp`. They wipe their schema on every run, so they will not touch
the database you are developing against.

**Why the tests need a real database.** Every rule worth testing
here lives in Postgres: the ledger's append-only triggers,
row-level security, the deferred share-sum constraint, the audit
hash chain. An in-memory stand-in would test none of it and would
pass anyway.

## Configuration

Read once at startup and validated there, so a missing value stops
the process with a readable message instead of surfacing as a
confusing error on the first request that needs it.

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | `jdbc:postgresql://127.0.0.1:5432/csp` | Postgres connection string for the API |
| `DATABASE_USER` / `DATABASE_PASSWORD` | `csp` / `csp` | From the vault in every deployed environment — never committed |
| `PORT` | `8080` | API port |
| `JWT_SECRET` | *(none)* | ≥32 chars. No default on purpose — a fallback secret is a production incident waiting for the one deploy that forgets it |
| `INTEGRATIONS_MODE` | `mock` | `mock`, `stub` or `http`. `mock` reads the demo CSVs in `demo/fixtures/`; `stub` answers from rules (the tests use it); `http` calls the real endpoints. `mock` and `stub` are refused under `prod`. |
| `INTEGRATIONS_FIXTURES_DIR` | *(unset)* | Where the mock adapters read the demo CSVs from. Unset, the checkout layout decides (`demo/fixtures` from the repo root, `../demo/fixtures` from `api/`). |
| `CORS_ORIGINS` | `http://localhost:[*],http://127.0.0.1:[*]` | Comma-separated origin *patterns*. Deployment sets the real hostnames. |
| `CSP_AUTH_SERVER_ENABLED` | `true` | The embedded authorization server. Set `false` and `CSP_OIDC_ISSUER_URI` to detach to an external issuer. |
| `CSP_AUTH_SERVER_ISSUER_URI` | `http://localhost:8080` | |
| `CSP_AUTH_SERVER_CLIENT_ID` | `csp-console` | |
| `CSP_AUTH_SERVER_CONSOLE_USERS_<n>_*` | *(none)* | Console accounts for the embedded authorization server; see "Console accounts". No accounts means no console sign-in. |
| `SPRING_DATA_REDIS_HOST` / `_PORT` | `127.0.0.1` / `6379` | OTP challenges, rate limits (backend integration tests only). |
| `HSM_ENABLED` / `HSM_CONFIG` / `HSM_PIN` | `false` | The in-country HSM. Off locally; the `prod` profile refuses to start without it. |
| `OTP_ECHO` | `false` | Local-only opt-in. Returns the code in the response. Refused under `prod`. |
| `OTP_FIXED_CODE` | *(unset)* | Local-only opt-in. Pins the code. Refused under `prod`. |
| `ROLL_FILE_SIGNING_KEY` / `ROLL_FILE_PASSPHRASE` | *(unset)* | PGP signing key for roll files. From Vault; generated ephemerally if unset. |
| `EVIDENCE_MODE` / `EVIDENCE_ENDPOINT` / `EVIDENCE_BUCKET` / `EVIDENCE_ACCESS_KEY` / `EVIDENCE_SECRET_KEY` | `local` | Evidence store. `local` writes to `./var/evidence`; `s3` writes to a bucket. |
| `LOG_LEVEL` | `info` | |

**No secret value belongs in a doc, a commit, or a chat message.**
If a value is missing, the process fails at startup; that is the
behaviour, not a bug.

## Architecture

```
api/                    Java 25 · Spring Boot · Flyway
  src/main/java/ng/csp/api/
    auth/               member verification sessions, console auth
    authserver/         embedded Spring Authorization Server
    enrolment/          five-step joining flow, consent records,
                        mandates, manual-review queue
    payroll/            mandate register, batch build, authorisation,
                        remittance ingestion, reconciliation, reversals
                        (batch engine — Phase 2)
    schedule/           schedule-file ingestion, signed roll files
    integration/        one typed interface per external source
                        (IPPIS, NIN, SMS, payout) with mock adapters
                        reading demo/fixtures/
    member/             member record, tiers, CSP-ID, beneficiaries
    claim/              the old claims model — being replaced by
                        benefit cases (Phase 3)
    evidence/           document upload flow (presigned URLs)
    domain/             pricing, rails (being removed), shared rules
    config/             startup validation, safety checks
    crypto/             NIN tokenisation, PGP roll-file signing
    rollfile/           signed roll-file generation
    sponsor/            sponsor/MDA records and projections
    web/                API controllers
src/                    frontends — member surfaces and consoles
demo/fixtures/          roster.csv, deduction_instruction.csv,
                        remittance.csv, payout.csv
```

**Money never touches a float.** Minor units (kobo) as integers, end
to end. Formatting is the client's job, because only the client
knows the member's language.

**The ledger cannot be edited.** Corrections are new rows with a
reversal reference. If you are reaching for an `UPDATE`, the model
is wrong, not the constraint.

## Deployment

Nothing here deploys from a laptop. Deployment configuration lives
in `deploy/`; confirm the current layout against the branch. The
database is owned outside the application chart — a chart that can
create a database will eventually delete one. L3 and L4 data stays
in Nigeria; NINs are tokenised, never stored in the clear.

## What was removed — do not re-add it

- **Keycloak.** Removed; the embedded Spring Authorization Server
  is the console sign-in. Do not add Keycloak setup steps back.
- **Redis as a demo dependency.** Redis is not needed for the demo
  (`docker compose up -d` starts Postgres only); it remains,
  profile-gated, for the backend integration tests (`make
  test-api`). Do not make the demo depend on it again.
- **Fixed one-time codes in setup.** `OTP_ECHO` / `OTP_FIXED_CODE`
  exist only as local-only opt-ins with safe defaults, are never
  committed, and are refused under `prod`. No fixed code belongs in
  a doc, a script, or a deployment.
- **The four collection rails** (federal / state / private
  employer / self-pay). Federal payroll batch only, now. State and
  local return later as adapters, not as live rails.
- **Member accounts and sign-in screens.** Members verify by
  one-time code into a short-lived session. There is no member
  account system to set up.
- **Back-office enrolment without consent.** Membership follows
  invitation plus the member's explicit opt-in. There is no
  endpoint that enrols someone without their consent record.

## Known gaps

Real, and deliberately not papered over. The design document (§13)
carries the open decisions — tier figures, exit rules, the
net-pay floor, tier-change windows, the IPPIS route, the NIN
verification provider, pilot size, benefit service standards.

- **Batch engine and benefit cases** are the flows still being
  built. The demo script marks them as such; do not present them
  as working until they have landed.
- **Review queue** has API endpoints but no console screen yet.
- **Translations are machine-drafted** and have had no
  native-speaker pass.
- **Benefit figures are illustrative**, pending fund modelling
  and legal confirmation.
- **Real adapters are not built.** The interfaces, the mock
  adapters, and the replay behaviour exist; an implementation that
  speaks to NIMC, an SMS aggregator, and the bank rails does not
  yet exist in this repo.
