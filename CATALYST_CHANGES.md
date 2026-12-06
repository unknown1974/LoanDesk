# Change record

This record summarizes application and deployment changes. Git history contains the complete file-level details.

## December 2026

### Interface and loan history

- Refreshed navigation, dashboards, authentication screens and shared components.
- Added bundled DM Sans fonts, Lucide icons and authentication artwork. Font and icon license notices are included under `client/public/licenses`.
- Preserved the initial interest terms when a loan without rate history receives new terms effective from its next period.

### Loan editing and reminders

- Added a review step for loan changes and rejected saves when the reviewed billing day becomes stale.
- Refreshed affected due-date reminders after date, schedule or borrower corrections.
- Added portfolio access, loan creation, editing and financial calculation tests.
- Supported admin portfolio switching while preserving lender ownership boundaries.
- Added fixed monthly interest and backdated loan entry.

### Repository documentation

- Consolidated the Catalyst release procedure into an operator-focused guide.
- Removed obsolete deployment plans, internal troubleshooting transcripts and approval history.
- Updated transaction guidance, test coverage descriptions and environment setup instructions.

## November 2026

### Separate Catalyst hosting

- Packaged the frontend for Catalyst Web Client Hosting and the API for AppSail on Node 24.
- Added independent build commands, private release preparation and upload exclusions.
- Added public API-origin configuration, relative frontend assets and hosted hash routing.
- Opened the HTTP listener before database initialization; added readiness checks and graceful shutdown.
- Added a protected endpoint for externally scheduled due-date notifications.
- Preserved local development scheduling while disabling the in-process timer on AppSail.
- Updated dependencies and lockfiles to address advisories identified during deployment preparation.

### Browser login fix

- Prevented duplicate `Access-Control-Allow-Origin` headers from Catalyst and Express.
- Retained exact frontend-origin checks in the API.
- Added live checks for both preflight and actual response headers, with optional authenticated login verification.
- Replaced inline receipt printing handlers with event listeners for Content Security Policy compatibility.

## Validation and operational notes

The December application release passed 18 server tests and seven deployment checks. Frontend builds and live API/header checks passed. Historical dependency audits describe the versions checked at release time and are not a current security guarantee.

The services currently run in Catalyst Development. Transactions are used when MongoDB supports them; standalone deployments retain limitations described in the [deployment guide](CATALYST_DEPLOYMENT.md). Generated packages and private environment settings are excluded from source control.
