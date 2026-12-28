# LoanDesk

Multi-user lending and interest management (super admin, lenders, borrowers): borrowers, loans with individual rates, partial payments,
immutable payment history with reversals, interest-period history, in-app due-date notifications, reports.

Stack: React + Vite + Tailwind · Node + Express · MongoDB (Mongoose) · JWT · node-cron.

## Getting started

Use Node 24 LTS and a MongoDB (local or Atlas). Catalyst is configured for Node 24.

```bash
# 1. API
cd server
npm ci
cp .env.example .env      # set MONGODB_URI, JWT_SECRET, OWNER_EMAIL, OWNER_PASSWORD
npm run seed              # creates your login
npm run seed:demo         # optional: sample borrowers, loans and payments (empty DB only)
npm run dev               # http://localhost:5000

# 2. Web app (second terminal)
cd client
npm ci
npm run dev               # http://localhost:5173  (proxies /api to :5000)
```

Run `npm test` from the repository root for configuration, interest calculations, portfolio access and loan-edit tests. Deployment checks run with `npm run test:deployment` after building the backend.

## Repository structure

| Directory | Purpose |
|---|---|
| `client/` | React interface, bundled assets and third-party license notices |
| `server/` | Express API, database models, jobs, seed scripts and tests |
| `scripts/` | Reproducible build, deployment preparation and verification tools |

Use `.env.example` files as templates. Keep actual credentials and generated output outside source control. The owner seed creates or resets the configured administrator; use demo data only with an empty development database.

## Zoho Catalyst deployment

See [CATALYST_DEPLOYMENT.md](CATALYST_DEPLOYMENT.md) for the build, private environment settings,
scheduled notifications, verification and operational requirements.
Release summaries are recorded in [CATALYST_CHANGES.md](CATALYST_CHANGES.md).

The frontend is deployed separately on Catalyst Web Client Hosting; the API runs on AppSail.

- [Open LoanDesk](https://loandesk-60093268814.development.catalystserverless.in/app/index.html)
- [API health](https://loandesk-api-50047454861.development.catalystappsail.in/api/health)

Both are in the existing **Development** environment. From the repository root:

Follow the deployment guide for the exact PowerShell build and deploy commands. Pushing source to GitHub and deploying to Catalyst are separate steps unless an automatic deployment pipeline is configured.

## Roles and approvals

| Role | How they get an account | What they can do |
|---|---|---|
| **Super admin** | Created by `npm run seed` | Lends using their own lender code, manages accounts, and can open each lender’s portfolio. |
| **Lender** | Created by the super admin, **or** requests one at `/register/lender` and the super admin approves | Sees and manages only their own borrowers, loans, payments, reports and notifications. Approves their borrowers' login requests. |
| **Borrower** | Requests a login at `/register/borrower` using their lender's **lender code**; the lender **or** the super admin approves | Read-only page: their loan amount, time running, rate, dues, interest by month, payment history and status. |

- Each lender has a **lender code** (Settings page). Borrowers type it when requesting a login so the request reaches the right lender.
- On approval, a borrower login is linked to a borrower record: you pick one from a list, or leave it on "Auto" to match by phone number (or create a new record).
- Accounts can be disabled and re-enabled under **Accounts**. Disabling logs the person out on their next request.
- Lenders can never see each other's data: every query is filtered by the owning lender on the server.

### Managing your own lending and other lenders

1. Sign in as the admin. **My lending** shows the borrowers, outstanding principal, collections and due dates for your own loans.
2. To manage someone else’s loans, choose their name under **Switch portfolio**, or open **Accounts** and select **Open dashboard** beside the lender. Borrowers, loans, payments, statements and reports use the lender shown above the page. Choose **My lending** to return to your own books.
3. Borrowers requesting access should use the code of the person who lent them the money. Each lender receives their own due-date reminders. The admin’s notification bell and account settings always belong to the signed-in admin.

Existing multi-user records stay with their saved lender. This change needs no database migration or additional admin login. A disabled lender’s login stays blocked while the admin can continue servicing their loans.

### Upgrading from the single-user version
1. Replace the project files, then in `server` run `npm install` (no new packages) and `npm run seed` again.
   This converts your login to super admin and assigns all your existing borrowers, loans, payments and notifications to you.
2. Everyone must log in again (old sessions are not valid any more).

## How the money works

- Amounts are integer **paise**; rates are **basis points per month** (2% = 200). No floating-point rupees stored.
- Each loan is billed in monthly periods anchored to its start day (31 Jan → 28 Feb → 31 Mar).
- Percentage interest for a period is calculated on the **principal at the start of that period**, then frozen
  (rate, method and principal are snapshotted on the period). Principal repaid mid-period lowers the *next* period.
- Methods: `monthly` (principal × rate) or `daily` (principal × rate ÷ 30 × days in period).
- In **Loans**, open a loan and choose **Edit loan**. Admins can edit the selected portfolio and lenders can edit their own. **Review changes** previews the next due date, principal and unpaid interest before saving.
- Editing loan interest defaults to **Unpaid months and future periods**. Each eligible bill uses its own opening principal and dates. Any interest collected against a month locks its interest, including a partial payment. Principal payments alone leave interest editable. Choose **From the next billing period** to schedule a future change. In **Interest periods**, use **Edit month** for a single bill or **Apply … to unpaid months** to reconcile existing bills with the saved loan terms. Review the amounts by due date before saving. Closed loans allow date and note corrections.
- Interest payments are applied to the oldest unpaid periods first; partial payments are supported.
- Payments can't be edited or deleted. A wrong entry is fixed with **Reverse**, which adds a reversal record.
  A principal payment can't be reversed once a new interest period has started (it would rewrite interest already calculated).
- **Lending date** defaults to today in India. For late entries, use the actual day the money was lent. LoanDesk generates the elapsed billing periods and the current one. Record any payments already collected separately.
- **Fixed monthly interest** is optional. Leave it blank and enter the monthly ROI to calculate interest by percentage. Enter a rupee amount to charge that exact amount each month while principal remains, even after partial repayments. Zero means interest-free.

## Notifications

- Notifications appear in the bell at the top of the app. No SMS or email is sent.
- A daily job (default 9:00 AM IST, `CRON_SCHEDULE`) adds a notification for each unpaid interest period that is due
  in 3 days and again on the due date (`NOTIFY_DAYS_BEFORE=3,0`). Paid periods and inactive borrowers are skipped.
- The same period never notifies twice for the same day offset, so running the check repeatedly is safe.
- With the local timer enabled, the check also runs when the server starts. "Check now" in the bell runs it on demand.
- The server must be running at the scheduled time. If it was off on the exact day, that day's notification is missed
  (the Dashboard still lists anything overdue).
- On AppSail the in-process timer is disabled. Configure Catalyst Cron to call the protected job endpoint
  as described in the deployment guide; sleeping instances cannot run `node-cron` reliably.
- Click a notification to open that loan.

## Before production

- Use a long random `JWT_SECRET`, HTTPS, and set `CLIENT_ORIGIN` to your real site.
- Loan edits and payments use transactions on Atlas or a MongoDB replica set. Schedule and borrower corrections require this setup. Standalone MongoDB supports payments without transactions.
- Review audit logs (`auditLogs` collection) periodically.
- Verify backups, transaction rollback, concurrent writes and browser workflows in a separate test environment before Production promotion.

## Third-party notices

Bundled font and icon license notices are in [`client/public/licenses`](client/public/licenses). No project-wide open-source license has been selected; third-party notices apply to their respective assets and dependencies.
