import { Loan } from '../loans/loan.model.js';
import { InterestPeriod, statusFor } from './interestPeriod.model.js';
import { calculateInterestPaise, periodBounds } from './interest.engine.js';
import { todayIST } from '../../utils/dates.js';
import { loanWrite } from '../../config/database.js';

export function periodValues(loan, index, openingPrincipalPaise) {
  const { periodStart, periodEnd } = periodBounds(loan.startDate, index);
  const interestDuePaise = calculateInterestPaise({
    principalPaise: openingPrincipalPaise,
    fixedInterestPaise: loan.fixedInterestPaise,
    rateBps: loan.monthlyRateBps,
    periodStart,
    periodEnd,
    method: loan.interestMethod,
  });
  return {
    lenderId: loan.lenderId,
    loanId: loan._id,
    index,
    periodStart,
    periodEnd,
    openingPrincipalPaise,
    rateBps: loan.monthlyRateBps,
    method: loan.fixedInterestPaise != null ? 'fixed' : loan.interestMethod,
    interestDuePaise,
    status: interestDuePaise === 0 ? 'paid' : 'open',
  };
}

async function createPeriod(loan, index, openingPrincipalPaise) {
  const values = periodValues(loan, index, openingPrincipalPaise);
  try {
    // Concurrent cold starts/requests may reach the same period together.
    // Never replace the snapshot that the first writer committed.
    return await InterestPeriod.findOneAndUpdate(
      { loanId: loan._id, lenderId: loan.lenderId, index }, { $setOnInsert: values },
      { upsert: true, new: true, runValidators: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    const existing = await InterestPeriod.findOne({ loanId: loan._id, lenderId: loan.lenderId, index });
    if (!existing) throw error;
    return existing;
  }
}

// Makes sure every billing period up to "today" exists, then refreshes the loan summary.
export async function rollLoan(loan, today = todayIST()) {
  if (loan.status === 'active') {
    let last = await InterestPeriod.findOne({ loanId: loan._id, lenderId: loan.lenderId }).sort({ index: -1 });
    if (!last || (last.periodEnd <= today && loan.outstandingPrincipalPaise > 0)) loan.markModified('nextDueDate');
    if (!last) last = await createPeriod(loan, 0, loan.outstandingPrincipalPaise);
    // A new period starts once the previous one has ended and principal is still outstanding.
    while (last.periodEnd <= today && loan.outstandingPrincipalPaise > 0) {
      last = await createPeriod(loan, last.index + 1, loan.outstandingPrincipalPaise);
    }
  }
  return refreshLoan(loan);
}

// Recomputes nextDueDate and open/closed status from the periods.
export async function refreshLoan(loan) {
  const unpaid = await InterestPeriod.find({ loanId: loan._id, lenderId: loan.lenderId, status: { $ne: 'paid' } }).sort({ index: 1 }).limit(1);
  loan.nextDueDate = unpaid[0]?.periodEnd ?? null;
  loan.status = loan.outstandingPrincipalPaise === 0 && unpaid.length === 0 ? 'closed' : 'active';
  if (loan.isModified()) await loan.save();
  return loan;
}

// A reader may advance the schedule. Re-read the owner and terms in the same
// transaction as that write, so an edit cannot race a stale billing snapshot.
export async function rollCurrentLoan(loan, today = todayIST()) {
  if (loan.status !== 'active' || loan.outstandingPrincipalPaise === 0) return loan;
  const currentPeriod = await InterestPeriod.exists({ loanId: loan._id, lenderId: loan.lenderId, periodEnd: { $gt: today } });
  if (currentPeriod) return loan;
  return advanceSchedule(loan, today);
}

function advanceSchedule(loan, today) {
  return loanWrite(async (session) => {
    const current = session ? await Loan.findOne({ _id: loan._id, lenderId: loan.lenderId }) : loan;
    return rollLoan(current, today);
  });
}

export async function rollAllActiveLoans(today = todayIST(), scope = {}) {
  const loans = await Loan.find({ status: 'active', ...scope });
  // An overdue or prepaid loan may already have a current billing period.
  // Check periods, not nextDueDate, in bounded batches even for the global job.
  const billable = loans.filter(loan => loan.outstandingPrincipalPaise > 0);
  const batchSize = 250;
  for (let i = 0; i < billable.length; i += batchSize) {
    const batch = billable.slice(i, i + batchSize);
    const periods = await InterestPeriod.find({
      ...scope, loanId: { $in: batch.map(loan => loan._id) }, periodEnd: { $gt: today },
    }).select('loanId lenderId -_id').lean();
    const current = new Set(periods.map(p => `${p.lenderId}:${p.loanId}`));
    for (const loan of batch) {
      if (!current.has(`${loan.lenderId}:${loan._id}`)) await advanceSchedule(loan, today);
    }
  }
  return loans.length;
}

export async function unpaidInterestPaise(loanId) {
  const periods = await InterestPeriod.find({ loanId, status: { $ne: 'paid' } });
  return periods.reduce((s, p) => s + (p.interestDuePaise - p.interestPaidPaise), 0);
}

export { statusFor };
