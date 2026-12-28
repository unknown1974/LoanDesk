import { InterestPeriod } from '../interest/interestPeriod.model.js';
import { periodBounds } from '../interest/interest.engine.js';
import { periodValues } from '../interest/interest.service.js';
import { Loan } from './loan.model.js';
import { Borrower } from '../borrowers/borrower.model.js';
import { Payment } from '../payments/payment.model.js';
import { refreshLoanReminders } from '../notifications/notification.service.js';
import { AuditLog } from '../auditLog.js';
import { scopeFilter } from '../../middleware/auth.js';
import { todayIST } from '../../utils/dates.js';
import { HttpError } from '../../utils/httpError.js';
import { canEditPeriod, revisedPeriod, historyFromBills } from './periodCorrections.js';

function editableFields(loan) {
  return {
    borrowerId: String(loan.borrowerId), startDate: loan.startDate, notes: loan.notes,
    originalPrincipalPaise: loan.originalPrincipalPaise, monthlyRateBps: loan.monthlyRateBps,
    fixedInterestPaise: loan.fixedInterestPaise, interestMethod: loan.interestMethod,
  };
}

export function interestEditOptions(loan, periods, hasPayments, today = todayIST()) {
  const changes = (loan.rateHistory ?? []).slice(1);
  const hasScheduledChange = changes.some(entry => entry.effectiveFrom > today);
  const canCorrectOriginal = loan.status === 'active' && !hasPayments &&
    loan.originalPrincipalPaise === loan.outstandingPrincipalPaise &&
    !periods.some(p => p.interestPaidPaise > 0) &&
    changes.every(entry => entry.effectiveFrom > today);
  const editable = loan.status === 'active' ? periods.filter(canEditPeriod) : [];
  return { canCorrectOriginal, hasScheduledChange, editableCount: editable.length,
    differingCount: editable.filter(p => revisedPeriod(p, loan) !== p).length };
}

// Plan against the original snapshots. Payment allocations reference period IDs,
// so a date correction moves those periods in place and preserves billed amounts.
export function planEdit(loan, body, periods, firstPayment, today = todayIST()) {
  const before = editableFields(loan);
  const after = {
    ...before, borrowerId: body.borrowerId ?? before.borrowerId,
    originalPrincipalPaise: body.principalPaise ?? before.originalPrincipalPaise,
    startDate: body.startDate ?? before.startDate, notes: body.notes ?? before.notes,
  };
  if (body.fixedInterestPaise != null) {
    after.fixedInterestPaise = body.fixedInterestPaise;
    after.monthlyRateBps = undefined;
    after.interestMethod = 'monthly';
  } else if (body.monthlyRateBps != null || body.interestMethod != null) {
    after.monthlyRateBps = body.monthlyRateBps ?? before.monthlyRateBps;
    if (after.monthlyRateBps == null) throw new HttpError(400, 'Enter a monthly ROI to switch from fixed interest');
    after.fixedInterestPaise = undefined;
    after.interestMethod = body.interestMethod ?? before.interestMethod;
  }

  const dateChanged = before.startDate.getTime() !== after.startDate.getTime();
  const principalChanged = before.originalPrincipalPaise !== after.originalPrincipalPaise;
  const borrowerChanged = before.borrowerId !== after.borrowerId;
  const valuesChanged = before.fixedInterestPaise !== after.fixedInterestPaise ||
    before.monthlyRateBps !== after.monthlyRateBps || before.interestMethod !== after.interestMethod;
  const repaid = before.originalPrincipalPaise - loan.outstandingPrincipalPaise;
  const paid = Boolean(firstPayment || repaid || periods.some((p) => p.interestPaidPaise > 0));
  const history = loan.rateHistory ?? [];
  const closed = loan.status === 'closed';
  const protectedPeriods = closed || paid || history.length > 1;
  const { canCorrectOriginal, hasScheduledChange } = interestEditOptions(loan, periods, paid, today);
  const applyScheduledNow = hasScheduledChange && body.interestTiming === 'original';
  const target = body.periodId && periods.find(p => String(p._id) === body.periodId);
  if (body.periodId && !target) throw new HttpError(404, 'Billing period not found on this loan');
  if (target && !canEditPeriod(target)) throw new HttpError(409, 'Interest has been paid for this month. Refresh the loan.');
  const correctUnpaid = !target && (body.interestTiming === 'unpaid' || (!body.interestTiming && valuesChanged));
  const termsChanged = !target && (valuesChanged || applyScheduledNow);
  const correctInterest = termsChanged && body.interestTiming === 'original';

  if (closed && (principalChanged || borrowerChanged || termsChanged || target || correctUnpaid)) {
    throw new HttpError(400, 'Only the lending date and notes can be edited on a closed loan');
  }
  if (borrowerChanged && paid) throw new HttpError(400, 'The borrower must match the recorded payments');
  if (!canCorrectOriginal && correctInterest) throw new HttpError(400, 'Interest changes must start next period after a payment or an effective rate change');
  if (dateChanged && (firstPayment?.paymentDate < after.startDate || (!correctInterest && history[1]?.effectiveFrom < after.startDate))) {
    throw new HttpError(400, 'The lending date must be on or before the first payment and interest change');
  }
  if (after.originalPrincipalPaise < repaid) throw new HttpError(400, 'Principal cannot be less than the amount already repaid');

  const outstanding = after.originalPrincipalPaise - repaid;
  const rebuild = correctInterest || (!protectedPeriods && (dateChanged || principalChanged));
  const billing = { ...loan, ...(correctInterest ? after : before), startDate: after.startDate };
  let rows = rebuild ? [] : periods.map((p) => dateChanged ? { ...p, ...periodBounds(after.startDate, p.index) } : p);
  if (dateChanged && rows.at(-1)?.periodStart > today) {
    throw new HttpError(400, 'This date would remove a billed period. Choose an earlier date.');
  }
  if (loan.status === 'active' && outstanding > 0) {
    while (!rows.length || rows.at(-1).periodEnd <= today) {
      const index = rows.length;
      rows.push({ ...periodValues(billing, index, outstanding), interestPaidPaise: 0 });
    }
  }
  const periodChanges = [];
  if (correctUnpaid || target) {
    rows = rows.map(row => {
      if (!canEditPeriod(row) || (target && row.index !== target.index)) return row;
      const revised = revisedPeriod(row, after);
      const old = periods[row.index];
      if (old && (revised !== row || (rebuild && old.interestDuePaise !== revised.interestDuePaise))) {
        periodChanges.push({ index: row.index, periodEnd: row.periodEnd, beforePaise: old.interestDuePaise,
          afterPaise: revised.interestDuePaise, beforeMethod: old.method, afterMethod: revised.method,
          beforeRateBps: old.rateBps, afterRateBps: revised.rateBps });
      }
      return revised;
    });
  }
  const unpaid = rows.filter((p) => p.status !== 'paid');
  const preview = {
    reviewedOn: today.toISOString().slice(0, 10),
    periodCount: rows.length, outstandingPrincipalPaise: outstanding,
    firstInterestBeforePaise: periods[0]?.interestDuePaise ?? null,
    firstInterestAfterPaise: rows[0]?.interestDuePaise ?? null,
    unpaidInterestPaise: unpaid.reduce((sum, p) => sum + p.interestDuePaise - p.interestPaidPaise, 0),
    nextDueDate: unpaid[0]?.periodEnd ?? null,
    periodChanges,
    interestFrom: termsChanged ? (correctInterest ? after.startDate : rows[periodChanges[0]?.index]?.periodStart ?? rows.at(-1)?.periodEnd) : null,
    status: closed || (outstanding === 0 && !unpaid.length) ? 'closed' : 'active',
  };
  if ((correctUnpaid && termsChanged) || periodChanges.length) {
    const loanTerms = target ? before : after;
    return { before, after: loanTerms, rows, preview, rebuild, dateChanged, borrowerChanged,
      termsChanged: true, rateHistory: historyFromBills(rows, loanTerms, history) };
  }
  const rateHistory = history.map((entry) => ({ ...entry }));
  if (!rateHistory.length && termsChanged && !correctInterest) {
    rateHistory.push({ fixedInterestPaise: before.fixedInterestPaise, rateBps: before.monthlyRateBps,
      method: before.interestMethod, effectiveFrom: after.startDate });
  }
  if (dateChanged && rateHistory.length && !correctInterest) {
    rateHistory[0].effectiveFrom = after.startDate;
    for (const entry of rateHistory.slice(1)) {
      const boundary = periods.findIndex((p) => p.periodEnd.getTime() === entry.effectiveFrom.getTime());
      if (boundary >= 0) entry.effectiveFrom = rows[boundary].periodEnd;
    }
  }
  if (termsChanged) {
    const entry = { fixedInterestPaise: after.fixedInterestPaise, rateBps: after.monthlyRateBps,
      method: after.interestMethod, effectiveFrom: preview.interestFrom };
    if (correctInterest) rateHistory.splice(0, rateHistory.length, entry);
    else {
      // Multiple edits before the same boundary replace the pending terms.
      const last = rateHistory.at(-1);
      if (rateHistory.length > 1 && last.effectiveFrom?.getTime() === entry.effectiveFrom?.getTime()) {
        rateHistory[rateHistory.length - 1] = entry;
      } else rateHistory.push(entry);
    }
  }
  return { before, after: target ? before : after, rows, preview, rateHistory, rebuild, dateChanged, borrowerChanged, termsChanged };
}

export async function editLoan(req, session, previewOnly = false) {
  const owner = scopeFilter(req);
  const loan = await Loan.findOne({ _id: req.params.id, ...owner });
  if (!loan) throw new HttpError(404, 'Loan not found');
  const body = req.body;
  if (body.version != null && body.version !== (loan.__v ?? 0)) {
    throw new HttpError(409, 'Loan changed. Refresh the page and review your changes again.');
  }
  if (body.borrowerId && body.borrowerId !== String(loan.borrowerId)) {
    if (!await Borrower.exists({ _id: body.borrowerId, ...owner, status: 'active' })) throw new HttpError(404, 'Active borrower not found');
  }
  const filter = { ...owner, loanId: loan._id };
  const periods = await InterestPeriod.find(filter).sort({ index: 1 }).lean();
  const payment = await Payment.findOne(filter).sort({ paymentDate: 1 }).select('paymentDate').lean();
  const today = todayIST();
  const plan = planEdit(loan.toObject(), body, periods, payment, today);
  const { before, after, rows, preview, rebuild, dateChanged, borrowerChanged, termsChanged } = plan;
  if (previewOnly) return preview;
  if (body.reviewedOn && body.reviewedOn !== preview.reviewedOn) {
    throw new HttpError(409, 'The billing day changed. Review your changes again.');
  }

  const operations = [];
  const changed = new Set(preview.periodChanges.map(p => p.index));
  for (const row of rows) {
    const existing = periods[row.index];
    if (!existing) {
      operations.push({ insertOne: { document: row } });
    } else if (rebuild || dateChanged || changed.has(row.index)) {
      const values = rebuild ? { ...row } : { periodStart: row.periodStart, periodEnd: row.periodEnd };
      if (changed.has(row.index)) Object.assign(values, { method: row.method, rateBps: row.rateBps,
        interestDuePaise: row.interestDuePaise, status: row.status });
      const update = { $set: values };
      if ((rebuild || changed.has(row.index)) && row.method === 'fixed') {
        delete values.rateBps;
        update.$unset = { rateBps: 1 };
      }
      operations.push({ updateOne: { filter: { ...filter, _id: existing._id }, update } });
    }
  }
  if (rows.length < periods.length) operations.push({ deleteMany: { filter: { ...filter, index: { $gte: rows.length } } } });
  if ((operations.length || borrowerChanged) && !session) {
    throw new HttpError(409, 'Schedule and borrower corrections require MongoDB Atlas or a replica set');
  }
  loan.set(after);
  if (dateChanged || termsChanged) loan.rateHistory = plan.rateHistory;
  loan.outstandingPrincipalPaise = preview.outstandingPrincipalPaise;
  loan.nextDueDate = preview.nextDueDate;
  loan.status = preview.status;
  loan.markModified('notes');
  await loan.save();
  if (operations.length) await InterestPeriod.bulkWrite(operations, { session });
  if (rebuild || dateChanged || borrowerChanged || changed.size) {
    await refreshLoanReminders(loan, today);
  }
  await AuditLog.create({ ...owner, actor: req.user.email, action: 'edit_loan', entity: 'loan', entityId: loan._id,
    meta: { before, after, interestFrom: preview.interestFrom, periodChanges: preview.periodChanges } });
  return loan;
}
