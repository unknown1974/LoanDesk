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
const { rollLoan, rollAllActiveLoans, periodValues } = await import('../src/modules/interest/interest.service.js');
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

test('100 current loans need just one portfolio-scoped billing check', async (t) => {
  const today = todayIST();
  const loans = Array.from({ length: 100 }, () => ({
    _id: id(), lenderId: lender._id, outstandingPrincipalPaise: 10000, status: 'active',
  }));
  query(t, Loan, 'find', () => loans);
  let checks = 0;
  query(t, InterestPeriod, 'find', (filter) => {
    checks++;
    assert.deepEqual(filter, {
      lenderId: lender._id, loanId: { $in: loans.map(l => l._id) }, periodEnd: { $gt: today },
    });
    return loans.map(l => ({ lenderId: l.lenderId, loanId: l._id }));
  });
  assert.equal(await rollAllActiveLoans(today, { lenderId: lender._id }), 100);
  assert.equal(checks, 1);
});

test('global billing advances a loan due today even if a different owner has a future period', async (t) => {
  const today = new Date('2026-12-02T00:00:00Z');
  const loan = new Loan({
    lenderId: lender._id, status: 'active', startDate: addMonths(today, -1),
    outstandingPrincipalPaise: 100000, monthlyRateBps: 200,
  });
  query(t, Loan, 'find', () => [loan]);
  query(t, InterestPeriod, 'find', filter => filter.periodEnd
    ? [{ lenderId: admin._id, loanId: loan._id }]
    : [{ periodEnd: today }]);
  query(t, InterestPeriod, 'findOne', () => ({ index: 0, periodEnd: today }));
  const insert = t.mock.method(InterestPeriod, 'findOneAndUpdate', async (_, update) => update.$setOnInsert);
  t.mock.method(loan, 'save', async () => loan);
  await rollAllActiveLoans(today);
  assert.equal(insert.mock.callCount(), 1);
  assert.deepEqual(insert.mock.calls[0].arguments[0], { lenderId: lender._id, loanId: loan._id, index: 1 });
  assert.deepEqual(loan.nextDueDate, today);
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
    const dueInCurrentMonth = addDays(todayIST(), row.days).getUTCMonth() === todayIST().getUTCMonth();
    assert.equal(data.interestDueThisMonthPaise, dueInCurrentMonth ? row.interest : 0);
    assert.equal(data.unpaidBillsThisMonth, dueInCurrentMonth ? 1 : 0);
    assert.equal(data.upcoming.length, row.days <= 7 ? 1 : 0);
    const due = data.upcoming[0] || data.later[0];
    assert.equal(due.borrower, row.name);
    assert.equal(due.dueDate, addDays(todayIST(), row.days).toISOString());
  }
});

test('monthly interest due follows the Indian calendar and counts only remaining balances', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-31T18:31:00Z') }); // 1 Jan in India
  users(t);
  const loanId = id();
  query(t, Loan, 'find', (_, q) => q.mongooseOptions().lean
    ? [{ _id: loanId, borrowerId: { name: 'Borrower' }, outstandingPrincipalPaise: 1000000 }] : []);
  query(t, Payment, 'find', () => []);
  const bills = [
    ['2026-12-31', 60000, 0, 'open'],
    ['2027-01-01', 100000, 40000, 'partial'],
    ['2027-01-16', 75000, 75000, 'paid'],
    ['2027-01-31', 120000, 0, 'open'],
    ['2027-02-01', 80000, 0, 'open'],
  ];
  query(t, InterestPeriod, 'find', (filter) => bills
    .filter(([, , , status]) => status !== filter.status.$ne)
    .map(([due, interestDuePaise, interestPaidPaise, status]) => ({
      _id: id(), loanId, periodEnd: new Date(due), interestDuePaise, interestPaidPaise, status,
    })));
  const dashboard = async () => {
    const response = await request(lender, '/dashboard');
    assert.equal(response.status, 200);
    return [response.data.interestDueThisMonthPaise, response.data.unpaidBillsThisMonth];
  };
  assert.deepEqual(await dashboard(), [180000, 2]);
  bills.splice(1, 3);
  assert.deepEqual(await dashboard(), [0, 0]);
});

test('dashboard reports itemize the selected lender’s loans, monthly payments and unpaid bills', async (t) => {
  users(t);
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-28T12:00:00Z') });
  const day = value => new Date(value + 'T00:00:00Z');
  const loan = { _id: id(), borrowerId: { name: 'Report borrower' }, startDate: day('2026-10-19'),
    originalPrincipalPaise: 200000, outstandingPrincipalPaise: 180000 };
  const sameOwner = owner => assert.equal(String(owner), String(lender._id));
  function checkJoin(q) {
    const join = q.mongooseOptions().populate.loanId;
    sameOwner(join.match.lenderId);
    sameOwner(join.populate[0].match.lenderId);
    return join.match;
  }
  query(t, Loan, 'find', (filter, q) => {
    sameOwner(filter.lenderId);
    assert.equal(filter.status, 'active');
    if (!q.mongooseOptions().lean) return [];
    sameOwner(q.mongooseOptions().populate.borrowerId.match.lenderId);
    return [loan];
  });
  t.mock.method(InterestPeriod, 'aggregate', async () => []);
  query(t, InterestPeriod, 'find', (filter, q) => {
    sameOwner(filter.lenderId);
    assert.equal(checkJoin(q).status, 'active');
    assert.deepEqual(filter.periodEnd, { $gte: day('2026-12-01'), $lt: day('2027-01-01') });
    assert.equal(filter.status.$ne, 'paid');
    return [{ _id: id(), loanId: loan, periodStart: day('2026-11-19'), periodEnd: day('2026-12-19'),
      interestDuePaise: 7000, interestPaidPaise: 2000 }];
  });
  query(t, Payment, 'find', (filter, q) => {
    sameOwner(filter.lenderId);
    assert.equal(checkJoin(q).status, undefined); // Collections also include loans since closed.
    assert.deepEqual(filter.paymentDate, { $gte: day('2026-12-01'), $lte: day('2026-12-28') });
    const type = filter.$or[0].type;
    assert.deepEqual(filter.$or[1], { type: 'reversal', reversedType: type });
    const payment = { _id: id(), loanId: loan, type, amountPaise: 3000, paymentDate: day('2026-12-01'), method: 'upi' };
    return [payment, { ...payment, _id: id(), type: 'reversal', amountPaise: 1000 }];
  });
  for (const [who, prefix] of [[lender, ''], [admin, managed]]) {
    const report = async name => {
      const result = await request(who, prefix + '/reports/' + name);
      assert.equal(result.status, 200, JSON.stringify(result.data));
      return result.data;
    };
    const principal = await report('outstanding');
    assert.equal(principal.rows[0].startDate, loan.startDate.toISOString());
    assert.equal(principal.rows[0].originalPrincipalPaise, 200000);
    assert.equal(principal.totalPrincipalPaise, 180000);
    const due = await report('interest-due');
    assert.equal(due.rows[0].borrower, 'Report borrower');
    assert.deepEqual([due.rows[0].billedPaise, due.rows[0].paidPaise, due.totalPaise], [7000, 2000, 5000]);
    for (const type of ['interest', 'principal']) {
      const payments = await report('payments?type=' + type);
      assert.deepEqual(payments.rows.map(p => [p.borrower, p.amountPaise, p.method]),
        [['Report borrower', 3000, 'upi'], ['Report borrower', -1000, null]]);
      assert.equal(payments.totalPaise, 2000);
    }
  }
  assert.equal((await request(lender, '/reports/payments?type=other')).status, 400);
  assert.equal((await request(borrower, '/reports/interest-due')).status, 403);
  assert.equal((await request(lender, managed + '/reports/payments?type=interest')).status, 403);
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
  const body = { startDate, principalPaise: 300_000, fixedInterestPaise: 4500, version: 2 };
  for (const [who, prefix] of [[admin, managed], [lender, '']]) {
    const result = await request(who, prefix + url + '/preview', 'POST', body);
    assert.equal(result.status, 200);
    assert.equal(result.data.unpaidInterestPaise, 9000);
    assert.equal(result.data.firstInterestBeforePaise, 2000);
    assert.equal(result.data.firstInterestAfterPaise, 4500);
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

test('a pending change on an unpaid loan can be applied to the original bill', () => {
  const startDate = new Date('2026-01-01');
  const today = new Date('2026-01-05');
  const loan = { _id: id(), borrowerId: id(), lenderId: lender._id, startDate, status: 'active',
    originalPrincipalPaise: 100000, outstandingPrincipalPaise: 100000, monthlyRateBps: 200, interestMethod: 'monthly' };
  const period = { ...periodValues(loan, 0, 100000), interestPaidPaise: 0 };
  const scheduled = planEdit(loan, { fixedInterestPaise: 4500, interestTiming: 'next' }, [period], null, today);
  assert.equal(scheduled.preview.firstInterestAfterPaise, 2000);
  const saved = { ...loan, ...scheduled.after, rateHistory: scheduled.rateHistory };
  const plan = (body) => planEdit(saved, body, [period], null, today);
  assert.equal(plan({ notes: 'Updated' }).preview.unpaidInterestPaise, 2000);
  assert.equal(plan({ fixedInterestPaise: 5500, interestTiming: 'next' }).rateHistory.length, 2);
  const corrected = plan({ fixedInterestPaise: 4500, interestTiming: 'original' });
  assert.equal(corrected.preview.firstInterestBeforePaise, 2000);
  assert.equal(corrected.preview.firstInterestAfterPaise, 4500);
  assert.equal(corrected.preview.unpaidInterestPaise, 4500);
  assert.equal(corrected.rateHistory.length, 1);
  assert.deepEqual(corrected.rateHistory[0].effectiveFrom, startDate);
  const zero = plan({ monthlyRateBps: 0 });
  assert.equal(zero.rows[0].method, 'monthly');
  assert.equal(zero.preview.unpaidInterestPaise, 0);
  assert.equal(zero.preview.nextDueDate, null);
  assert.throws(() => planEdit(saved, { fixedInterestPaise: 0, interestTiming: 'original' },
    [period], null, period.periodEnd), /next period/);
});

test('monthly ROI labels preserve zero, whole tens and fractional percentages', async () => {
  const { bpsToPct } = await import('../../client/src/format.js');
  assert.deepEqual([0, 250, 1000, 10000].map(bpsToPct), ['0%', '2.5%', '10%', '100%']);
});

test('reconcile a saved 6% loan with two open 8% bills and keep paid months intact', () => {
  const startDate = new Date('2026-11-23');
  const today = new Date('2026-12-28');
  const loan = { _id: id(), borrowerId: id(), lenderId: lender._id, startDate, status: 'active',
    originalPrincipalPaise: 1000000, outstandingPrincipalPaise: 1000000, monthlyRateBps: 600, interestMethod: 'monthly' };
  const bills = [0, 1].map(index => ({ ...periodValues({ ...loan, monthlyRateBps: 800 }, index, 1000000),
    _id: id(), interestPaidPaise: 0 }));
  const correction = { monthlyRateBps: 600, interestTiming: 'unpaid' };
  const plan = (body, firstPayment = null) => planEdit(loan, body, bills, firstPayment, today);
  const result = plan(correction);
  assert.deepEqual(result.preview.periodChanges.map(p => [p.beforePaise, p.afterPaise]), [[80000,60000],[80000,60000]]);
  assert.equal(result.preview.unpaidInterestPaise, 120000);
  assert.deepEqual(result.rows.map(p => p.rateBps), [600,600]);
  assert.deepEqual(result.rateHistory.map(h => h.rateBps), [600]);
  assert.deepEqual(plan({notes: 'Updating contact'}).preview.periodChanges, []);
  for (const paid of [20000,80000]) {
    bills[0].interestPaidPaise = paid;
    bills[0].status = paid === 80000 ? 'paid' : 'partial';
    const mixed = plan(correction, { paymentDate: startDate });
    assert.equal(mixed.rows[0], bills[0]);
    assert.deepEqual(mixed.rows.map(p => p.interestDuePaise), [80000,60000]);
    assert.deepEqual(mixed.rateHistory.map(h => h.rateBps), [800,600]);
    assert.throws(() => plan({periodId: String(bills[0]._id), fixedInterestPaise: 500}), /paid/);
  }
  assert.throws(() => plan({periodId: String(id()), monthlyRateBps: 600}), /not found/);
});

test('a single-month correction uses its opening balance and keeps other bills and future terms', () => {
  const startDate = new Date('2026-11-23');
  const loan = { _id: id(), borrowerId: id(), lenderId: lender._id, startDate, status: 'active',
    originalPrincipalPaise: 1000000, outstandingPrincipalPaise: 750000, monthlyRateBps: 800, interestMethod: 'monthly' };
  const bills = [1000000, 750000].map((opening, index) => ({ ...periodValues(loan, index, opening), _id: id(), interestPaidPaise: 0 }));
  const plan = body => planEdit(loan, body, bills, { paymentDate: startDate }, new Date('2026-12-28'));
  const one = plan({periodId: String(bills[0]._id), monthlyRateBps: 600});
  assert.equal(one.rows[0].interestDuePaise, 60000);
  assert.equal(one.rows[1], bills[1]);
  assert.equal(one.after.monthlyRateBps, 800);
  assert.deepEqual(one.rateHistory.map(h => h.rateBps), [600,800]);
  const all = plan({monthlyRateBps: 600});
  assert.deepEqual(all.rows.map(p => p.interestDuePaise), [60000,45000]);
  const zero = plan({periodId: String(bills[1]._id), fixedInterestPaise: 0});
  assert.equal(zero.rows[1].status, 'paid');
  assert.equal(zero.preview.unpaidInterestPaise, 80000);
});

test('saving unpaid-month changes writes only the eligible bill and records its old and new amounts', async (t) => {
  const startDate = addMonths(todayIST(), -1);
  const loan = new Loan({ borrowerId: id(), lenderId: lender._id, startDate, status: 'active',
    originalPrincipalPaise: 1000000, outstandingPrincipalPaise: 1000000, monthlyRateBps: 600, interestMethod: 'monthly' });
  const bills = [0, 1].map(index => ({ ...periodValues({ ...loan.toObject(), monthlyRateBps: 800 }, index, 1000000),
    _id: id(), interestPaidPaise: index ? 0 : 10000, status: index ? 'open' : 'partial' }));
  loan.save = () => loan.validate();
  query(t, Loan, 'findOne', () => loan);
  query(t, InterestPeriod, 'find', () => bills);
  query(t, Payment, 'findOne', () => ({ paymentDate: todayIST() }));
  query(t, Borrower, 'findOne', () => null);
  t.mock.method(Notification, 'deleteMany', async () => {});
  const writes = t.mock.method(InterestPeriod.collection, 'bulkWrite', async () => ({}));
  const audit = t.mock.method(AuditLog, 'create', async () => {});
  const req = { params: { id: loan._id }, user: { sub: String(lender._id), email: lender.email },
    body: { monthlyRateBps: 600, interestTiming: 'unpaid', version: 0 } };
  const preview = await editLoan(req, {}, true);
  assert.equal(preview.unpaidInterestPaise, 130000);
  req.body.reviewedOn = preview.reviewedOn;
  await editLoan(req, {});
  const ops = writes.mock.calls[0].arguments[0];
  assert.equal(ops.length, 1);
  assert.deepEqual(ops[0].updateOne.filter, { lenderId: lender._id, loanId: loan._id, _id: bills[1]._id });
  const saved = ops[0].updateOne.update.$set;
  assert.equal(saved.interestDuePaise, 60000);
  assert.equal(saved.rateBps, 600);
  assert.equal(saved.interestPaidPaise, undefined);
  assert.deepEqual(audit.mock.calls[0].arguments[0].meta.periodChanges, preview.periodChanges);
  Object.assign(bills[1], saved);
  const repeated = await editLoan(req, {}, true);
  assert.deepEqual(repeated.periodChanges, []);
  assert.equal(repeated.unpaidInterestPaise, 130000);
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
  assert.deepEqual(loan.rateHistory.at(-1).effectiveFrom, periods.at(-1).periodEnd);
  await rollLoan(loan, periods.at(-1).periodEnd);
  assert.deepEqual(periods.map((p) => p.interestDuePaise), [75_050, 75_050, 50_000]);
  assert.deepEqual(periods.map((p) => p.method), ['fixed', 'fixed', 'monthly']);

  for (const terms of [{}, { fixedInterestPaise: -1 }, { fixedInterestPaise: 1.5 },
    { monthlyRateBps: 100, startDate: '2026-02-30' }, { monthlyRateBps: 100, startDate: addDays(today, 1) }]) {
    assert.equal((await create(terms)).status, 400);
  }
});
