# Catalyst deployment

LoanDesk deploys its React frontend and Express API independently. The current services use the **Development** environment in Catalyst's India data centre.

| Component | Service | Address |
|---|---|---|
| Frontend | Web Client Hosting | [LoanDesk](https://loandesk-60093268814.development.catalystserverless.in/app/index.html) |
| Backend | AppSail, Node 24, 512 MB | [API health](https://loandesk-api-50047454861.development.catalystappsail.in/api/health) |

## Prerequisites

- Node 24 LTS, npm and an authenticated Catalyst CLI.
- Install server dependencies with `npm ci --prefix server`.
- A configured `server/.env`; use `server/.env.example` as a reference.
- A local `.catalystrc` targeting the LoanDesk project (`104828000000021001`). This machine-specific file is intentionally excluded from Git. On a new machine, authenticate and select the project with the Catalyst CLI before preparing a release.
- A cloud-accessible MongoDB database. Use a replica set or Atlas for transactional writes and schedule/borrower corrections.

Run the following PowerShell commands from the repository root. Stop a running frontend development server with Ctrl+C before building if Windows reports locked dependency files. Continue only after each command succeeds.

## Backend

```powershell
npm test
npm run build:catalyst -- --backend
$env:CORS_MANAGED_BY_PLATFORM='true'
npm run test:deployment
$env:CLIENT_ORIGIN='https://loandesk-60093268814.development.catalystserverless.in'
npm run prepare:catalyst-release
Push-Location build/catalyst-release
catalyst deploy --only appsail:loandesk-api --project 104828000000021001 --dc in --non-interactive
Pop-Location
```

The release preparation requires `.env.catalyst.local` containing `MONGODB_URI`, `JWT_SECRET` and `JOB_SECRET`. Preserve the deployed values for an existing service. For a new environment, `npm run prepare:catalyst-env` copies the MongoDB URI from `server/.env` and generates separate random secrets; it preserves an existing private file. Generating different JWT secrets invalidates existing sessions, and changing the job secret requires updating the Cron header.

`build/appsail` contains API source and production dependencies. `build/catalyst-release` contains private CLI configuration outside the code-upload directory. Do not commit or share either generated directory. The root `app-config.json` deliberately excludes secrets; use the private release directory to deploy the backend.

Catalyst supplies CORS headers at its gateway. Keep `CORS_MANAGED_BY_PLATFORM=true` for this service to avoid duplicate headers. The API independently checks browser requests against the exact `CLIENT_ORIGIN`, without a path or trailing slash. Local standalone development uses Express CORS instead.

## Frontend

```powershell
$env:VITE_API_URL='https://loandesk-api-50047454861.development.catalystappsail.in'
npm run build:catalyst -- --frontend
catalyst deploy --only client --project 104828000000021001 --dc in --non-interactive
```

The build creates `build/frontend` with static assets and `client-package.json`. Deploy the frontend from the repository root. Hash routing supports page refreshes under Catalyst's `/app/` mount. Only public values belong in frontend environment variables. Update the client manifest version for releases as required by Catalyst, particularly before Production promotion.

## Verification

```powershell
node scripts/check-live.mjs
```

This checks the live API and requires exactly one correct allowed-origin header. Optional `--login` verifies the configured owner account and creates a normal login audit entry; it does not submit financial operations. Open the frontend, refresh with Ctrl+Shift+R and verify the changed screens. Check `/api/ready` for database readiness.

The most recent application release on 6 December 2026 passed 18 server tests and seven deployment checks. The frontend assets and live API access were verified over HTTP. These checks do not replace browser workflow testing or database concurrency tests.

## Daily notifications

The in-process timer is disabled on AppSail because idle instances can stop. Catalyst Cron `loandesk_daily_notifications` invokes the following daily at **09:00 Asia/Kolkata**:

- Method: `POST`
- URL: `https://loandesk-api-50047454861.development.catalystappsail.in/api/jobs/due-notifications`
- Headers: `Authorization: Bearer <JOB_SECRET>` and `Content-Type: application/json`
- Body: `{}`

`scripts/configure-catalyst-cron.cjs` creates this schedule using the authenticated Catalyst CLI and preserves an existing schedule with the same name. It does not execute the job immediately. Monitor schedule execution history; missed due-day offsets are not backfilled. For a larger portfolio, verify processing completes within AppSail's request limit.

## GitHub and release management

A GitHub push publishes source changes. This repository's documented release process separately builds and deploys to Catalyst using the CLI. Configure and verify an automatic deployment pipeline before relying on pushes to update the hosted app.

Keep database credentials, owner passwords, JWT/job secrets, `.catalystrc`, dependencies and build artifacts out of Git. Use the committed lockfiles for reproducible installs. Back up the database and configure separate environment settings before Production promotion.

Payments and loan edits use transactions when the connected database supports them. Standalone MongoDB falls back to nontransactional payment writes, while schedule and borrower corrections require a replica set. Validate rollback and concurrent writes against a dedicated test database before relying on them for production financial records.

## References

- [Change record](CATALYST_CHANGES.md)
- [Catalyst client manifest](https://docs.catalyst.zoho.com/en/cli/v1/project-directory-structure/client-directory/)
- [AppSail configuration](https://docs.catalyst.zoho.com/en/serverless/help/appsail/appsail-configurations/)
- [AppSail execution limits](https://docs.catalyst.zoho.com/en/serverless/help/appsail/appsail-basics/)
