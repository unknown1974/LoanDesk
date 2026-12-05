import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';

// Exercise the HTTP routes and real JWT middleware with isolated model fixtures.
process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/portfolio-test';
process.env.JWT_SECRET = 'portfolio-test-signing-key'.repeat(2);
const { default: app } = await import('../src/app.js');
const { User } = await import('../src/modules/auth/user.model.js');
const { Borrower } = await import('../src/modules/borrowers/borrower.model.js');
const { AuditLog } = await import('../src/modules/auditLog.js');
const { Loan } = await import('../src/modules/loans/loan.model.js');
const { Payment } = await import('../src/modules/payments/payment.model.js');
const { InterestPeriod } = await import('../src/modules/interest/interestPeriod.model.js');
const { todayIST, addDays, addMonths } = await import('../src/utils/dates.js');
const { rollLoan, periodValues } = await import('../src/modules/interest/interest.service.js');
const { editLoan, planEdit } = await import('../src/modules/loans/loanEdit.js');
const { Notification } = await import('../src/modules/notifications/notification.model.js');

const id = () => new mongoose.Types.ObjectId();
const account = (role, status = 'approved') => ({ _id: id(), email: role + '@example.test', role, status });
const admin = account('superadmin');
const lender = account('lender');
const disabled = account('lender', 'disabled');
const pending = account('lender', 'pending');
const borrower = account('borrower');
const accounts = [admin, lender, disabled, pending, borrower];
const managed = '/lenders/' + lender._id;
let server;
let base;

// Use Mongoose's own chainable queries; only replace execution against the database.
function query(t, model, method, read) {
  const original = model[method];
  t.mock.method(model, method, function (...args) {
    const q = original.apply(this, args);
    q.exec = async () => read(q.getFilter(), q);
    return q;
  });
}
function users(t) {
  query(t, User, 'findOne', (filter) => accounts.find((u) =>
    String(u._id) === String(filter._id) &&
    (!filter.role || u.role === filter.role) &&
    (!filter.status || filter.status.$in.includes(u.status))));
}
async function request(who, path, method = 'GET', body) {
  const token = jwt.sign({ sub: String(who._id) }, process.env.JWT_SECRET);
  const response = await fetch(base + path, {
    method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}
before(async () => {
  mongoose.connection.readyState = 1;
  app.locals.ready = true;
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port + '/api';
});
after(async () => {
  mongoose.connection.readyState = 0;
  await new Promise((resolve) => server.close(resolve));
});

test('dashboard principal, collections and due dates follow the selected owner', async (t) => {
  users(t);
  const portfolios = new Map([admin, lender].map((owner, i) => [String(owner._id), {
    loanId: id(), periodId: id(), name: ['Personal borrower', 'Managed borrower'][i],
    principal: [120000, 850000][i], interest: [2400, 17000][i], days: [2, 12][i],
  }]));
  const fixture = (filter) => {
    const row = portfolios.get(String(filter.lenderId));
    assert.ok(row, 'Every dashboard query must include the portfolio owner');
    return row;
  };
  query(t, Loan, 'find', (filter, q) => {
    const row = fixture(filter);
    if (!q.mongooseOptions().lean) return []; // periods in these fixtures are already current
    return [{ _id: row.loanId, borrowerId: { name: row.name }, outstandingPrincipalPaise: row.principal }];
  });
  query(t, Payment, 'find', (filter) => [{ type: 'interest', amountPaise: fixture(filter).interest, paymentDate: todayIST() }]);
  function period(row) {
    return { _id: row.periodId, loanId: row.loanId, interestDuePaise: row.interest, interestPaidPaise: 0,
      periodEnd: addDays(todayIST(), row.days), status: 'open' };
  }
  query(t, InterestPeriod, 'find', (filter) => [period(fixture(filter))]);
  for (const [viewer, path, owner] of [[admin, '/dashboard', admin], [admin, managed + '/dashboard', lender], [lender, '/dashboard', lender]]) {
    const { status, data } = await request(viewer, path);
    const row = portfolios.get(String(owner._id));
    assert.equal(status, 200);
    assert.equal(data.outstandingPrincipalPaise, row.principal);
    assert.equal(data.interestCollectedThisMonthPaise, row.interest);
    assert.equal(data.upcoming.length, row.days <= 7 ? 1 : 0);
    const due = data.upcoming[0] || data.later[0];
    assert.equal(due.borrower, row.name);
    assert.equal(due.dueDate, addDays(todayIST(), row.days).toISOString());
  }
});

test('creating borrowers assigns the selected owner and records the signed-in actor', async (t) => {
  users(t);
  t.mock.method(Borrower, 'create', async (doc) => ({ _id: id(), ...doc }));
  const log = t.mock.method(AuditLog, 'create', async () => {});
  for (const [path, owner] of [['/borrowers', admin], [managed + '/borrowers', lender], ['/lenders/' + disabled._id + '/borrowers', disabled]]) {
    const result = await request(admin, path, 'POST', { name: 'New borrower', phone: '9876543210', lenderId: String(pending._id) });
    assert.equal(result.status, 201);
    assert.equal(result.data.lenderId, String(owner._id));
    const entry = log.mock.calls.at(-1).arguments[0];
    assert.equal(entry.actor, admin.email);
    assert.equal(String(entry.lenderId), String(owner._id));
  }
});

test('management requires an admin and a serviceable lender account', async (t) => {
  users(t);
  for (const viewer of [lender, borrower]) {
    assert.equal((await request(viewer, '/lenders')).status, 403);
    assert.equal((await request(viewer, managed + '/dashboard')).status, 403);
  }
  for (const target of [pending._id, admin._id, borrower._id, id(), 'invalid']) {
    assert.equal((await request(admin, '/lenders/' + target + '/dashboard')).status, 404);
  }
  assert.equal((await request(borrower, '/dashboard')).status, 403);
  assert.equal((await request(disabled, '/dashboard')).status, 401);
});

test('a foreign record cannot be used for a statement, loan, payment or receipt', async (t) => {
  users(t);
  const foreign = id();
  for (const model of [Borrower, Loan, Payment]) {
    query(t, model, 'findOne', (filter) => {
      assert.equal(String(filter.lenderId), String(lender._id));
      assert.equal(String(filter._id), String(foreign));
      return null;
    });
  }
  const date = todayIST().toISOString();
  const cases = [
    ['/reports/statement/' + foreign], ['/loans/' + foreign], ['/payments/' + foreign + '/receipt'],
    ['/payments/' + foreign + '/reverse', { reason: 'Correction' }],
    ['/loans', { borrowerId: String(foreign), principalPaise: 1000, monthlyRateBps: 200, startDate: date }],
    ['/payments', { loanId: String(foreign), type: 'principal', amountPaise: 100, paymentDate: date }],
  ];
  for (const [path, body] of cases) {
    assert.equal((await request(admin, managed + path, body ? 'POST' : 'GET', body)).status, 404, path);
  }
});

test('manual reminder checks only process the signed-in lender', async (t) => {
  users(t);
  const ownRows = (filter) => { assert.equal(String(filter.lenderId), String(lender._id)); return []; };
  query(t, Loan, 'find', ownRows);
  query(t, InterestPeriod, 'find', ownRows);
  assert.deepEqual(await request(lender, '/notifications/check', 'POST'), { status: 200, data: { created: 0 } });
});

test('edit access, preview and stale-write checks follow the selected portfolio', async (t) => {
  users(t);
  const loan = new Loan({ lenderId: lender._id, borrowerId: id(), startDate: todayIST(),
    originalPrincipalPaise: 100_000, outstandingPrincipalPaise: 100_000, monthlyRateBps: 200 });
  loan.__v = 2;
  const period = new InterestPeriod(periodValues(loan, 0, 100_000)).toObject();
  query(t, Loan, 'findOne', (filter) => loan.lenderId.equals(filter.lenderId) ? loan : null);
  query(t, InterestPeriod, 'find', () => [period]);
  query(t, Payment, 'findOne', () => null);
  query(t, Borrower, 'findOne', (filter) => {
    assert.ok(loan.lenderId.equals(filter.lenderId));
    return loan.borrowerId.equals(filter._id) ? { name: 'Fixture', status: 'active' } : null;
  });
  const url = '/loans/' + loan._id;
  const startDate = addDays(todayIST(), -40);
  const body = { startDate, principalPaise: 300_000, fixedInterestPaise: 4500, interestTiming: 'original', version: 2 };
  for (const [who, prefix] of [[admin, managed], [lender, '']]) {
    const result = await request(who, prefix + url + '/preview', 'POST', body);
    assert.equal(result.status, 200);
    assert.equal(result.data.unpaidInterestPaise, 9000);
    assert.equal(result.data.nextDueDate, addMonths(startDate, 1).toISOString());
  }
  assert.equal(loan.originalPrincipalPaise, 100_000);
  assert.equal((await request(admin, url, 'PATCH', body)).status, 404);
  assert.equal((await request(lender, managed + url, 'PATCH', body)).status, 403);
  assert.equal((await request(borrower, url, 'PATCH', body)).status, 403);
  assert.equal((await request(lender, url, 'PATCH', { ...body, version: 1 })).status, 409);
  assert.equal((await request(lender, url, 'PATCH', { borrowerId: String(id()) })).status, 404);
  assert.equal((await request(lender, url, 'PATCH', { startDate: '' })).status, 400);
  assert.equal((await request(lender, url, 'PATCH', { lenderId: String(admin._id) })).status, 400);

  // Exercise the schedule writes and Mongoose casting with a test session.
  loan.save = () => loan.validate();
  const writes = t.mock.method(InterestPeriod.collection, 'bulkWrite', async () => ({}));
  query(t, InterestPeriod, 'findOne', () => null);
  const cleared = t.mock.method(Notification, 'deleteMany', async () => {});
  const audit = t.mock.method(AuditLog, 'create', async () => {});
  const req = { params: { id: loan._id }, user: { sub: String(admin._id), email: admin.email }, portfolioLender: lender, body };
  const result = await editLoan(req, {});
  assert.equal(result.fixedInterestPaise, 4500);
  assert.equal(result.monthlyRateBps, undefined);
  assert.equal(result.outstandingPrincipalPaise, 300_000);
  const [update, insert] = writes.mock.calls[0].arguments[0];
  assert.ok(period._id.equals(update.updateOne.filter._id));
  assert.equal(update.updateOne.update.$set.interestDuePaise, 4500);
  assert.equal(insert.insertOne.document.method, 'fixed');
  assert.ok(lender._id.equals(cleared.mock.calls[0].arguments[0].userId));
  assert.equal(audit.mock.calls[0].arguments[0].actor, admin.email);
});

test('edits preserve allocations, repayments and prior interest on a partially paid loan', () => {
  const day = (s) => new Date(s + 'T00:00:00Z');
  const today = day('2026-02-14');
  const loan = { borrowerId: id(), startDate: day('2026-01-30'), originalPrincipalPaise: 100_000,
    outstandingPrincipalPaise: 80_000, monthlyRateBps: 200, interestMethod: 'monthly', status: 'active' };
  const period = { ...periodValues(loan, 0, 100_000), _id: id(), interestPaidPaise: 500, status: 'partial' };
  const plan = (body) => planEdit(loan, body, [period], { paymentDate: day('2026-02-03') }, today);
  const result = plan({ principalPaise: 120_000, startDate: day('2026-01-31'), fixedInterestPaise: 1000 });
  assert.equal(result.preview.outstandingPrincipalPaise, 100_000);
  assert.equal(result.preview.unpaidInterestPaise, 1500);
  assert.equal(result.rows[0]._id, period._id);
  assert.deepEqual(result.preview.interestFrom, day('2026-02-28'));
  assert.throws(() => plan({ borrowerId: String(id()) }), /borrower/);
  assert.throws(() => plan({ principalPaise: 100 }), /already repaid/);
  assert.throws(() => plan({ startDate: day('2026-02-04') }), /first payment/);
  assert.throws(() => plan({ interestTiming: 'original', monthlyRateBps: 500 }), /next period/);
  loan.status = 'closed';
  loan.outstandingPrincipalPaise = 0;
  period.interestPaidPaise = period.interestDuePaise;
  period.status = 'paid';
  const closed = plan({ startDate: day('2026-01-29'), notes: 'Corrected' });
  assert.equal(closed.preview.status, 'closed');
  assert.equal(closed.preview.nextDueDate, null);
  assert.deepEqual(closed.rows[0].periodStart, day('2026-01-29'));
  assert.throws(() => plan({ principalPaise: 200_000 }), /closed/);
});

test('loan creation defaults to today and ROI, or bills a backdated fixed amount each month', async (t) => {
  users(t);
  const body = { borrowerId: String(id()), principalPaise: 5_000_000 };
  const today = todayIST();
  const path = managed + '/loans';
  let loan;
  const periods = [];
  query(t, Borrower, 'findOne', () => ({ lenderId: lender._id }));
  t.mock.method(AuditLog, 'create', async () => {});
  t.mock.method(Loan, 'create', async (doc) => {
    periods.length = 0;
    loan = new Loan(doc);
    loan.save = () => loan.validate();
    await loan.validate();
    return loan;
  });
  query(t, Loan, 'findOne', () => loan);
  query(t, InterestPeriod, 'findOne', () => periods.at(-1));
  query(t, InterestPeriod, 'find', () => periods.filter((p) => p.status !== 'paid'));
  t.mock.method(InterestPeriod, 'findOneAndUpdate', async (_, update) => {
    const period = new InterestPeriod(update.$setOnInsert);
    await period.validate();
    periods.push(period);
    return period;
  });

  const create = (terms) => request(admin, path, 'POST', { ...body, ...terms });
  const roi = await create({ monthlyRateBps: 200 });
  assert.equal(roi.status, 201, JSON.stringify(roi.data));
  assert.equal(roi.data.startDate, today.toISOString());
  assert.equal(periods[0].interestDuePaise, 100_000);

  const zero = await create({ startDate: '', fixedInterestPaise: 0, monthlyRateBps: 200 });
  assert.equal(zero.status, 201);
  assert.equal(periods[0].status, 'paid');
  assert.equal(periods[0].interestDuePaise, 0);

  const lent = addDays(today, -40);
  const manual = await create({ startDate: lent.toISOString().slice(0, 10), fixedInterestPaise: 75_050 });
  assert.equal(manual.status, 201, JSON.stringify(manual.data));
  assert.equal(manual.data.lenderId, String(lender._id));
  assert.equal(manual.data.nextDueDate, addMonths(lent, 1).toISOString());
  assert.deepEqual(periods.map((p) => p.interestDuePaise), [75_050, 75_050]);
  const switched = await request(admin, path + '/' + loan._id + '/rate', 'PATCH', { monthlyRateBps: 100 });
  assert.equal(switched.status, 200);
  await rollLoan(loan, periods.at(-1).periodEnd);
  assert.deepEqual(periods.map((p) => p.interestDuePaise), [75_050, 75_050, 50_000]);
  assert.deepEqual(periods.map((p) => p.method), ['fixed', 'fixed', 'monthly']);

  for (const terms of [{}, { fixedInterestPaise: -1 }, { fixedInterestPaise: 1.5 },
    { monthlyRateBps: 100, startDate: '2026-02-30' }, { monthlyRateBps: 100, startDate: addDays(today, 1) }]) {
    assert.equal((await create(terms)).status, 400);
  }
});
