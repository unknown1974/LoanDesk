import { Router } from 'express';
import { Loan } from '../loans/loan.model.js';
import { Payment } from '../payments/payment.model.js';
import { InterestPeriod } from '../interest/interestPeriod.model.js';
import { rollAllActiveLoans } from '../interest/interest.service.js';
import { asyncHandler } from '../../utils/httpError.js';
import { scopeFilter } from '../../middleware/auth.js';
import { addDays, addMonths, todayIST } from '../../utils/dates.js';

const router = Router();

// Net amount collected by type, treating reversals as negative.
function netByType(rows) {
  const out = { interest: 0, principal: 0 };
  for (const r of rows) {
    if (r.type === 'reversal') out[r.reversedType] -= r.amountPaise;
    else out[r.type] += r.amountPaise;
  }
  return out;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const today = todayIST();
    const scope = scopeFilter(req);
    await rollAllActiveLoans(today, scope);
    const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    const nextMonthStart = addMonths(monthStart, 1);

    const [activeLoans, payments, periods] = await Promise.all([
      Loan.find({ status: 'active', ...scope }).select('borrowerId outstandingPrincipalPaise')
        .populate({ path: 'borrowerId', select: 'name', match: scope }).lean(),
      Payment.find(scope).select('type reversedType amountPaise paymentDate').lean(),
      InterestPeriod.find({ ...scope, status: { $ne: 'paid' } })
        .select('loanId periodEnd interestDuePaise interestPaidPaise status')
        .sort({ periodEnd: 1, _id: 1 }).lean(),
    ]);

    const loanMap = new Map(activeLoans.map((loan) => [String(loan._id), loan]));
    const weekEnd = addDays(today, 7);
    const overdue = [];
    const upcoming = [];
    const later = [];
    let interestDueThisMonthPaise = 0;
    let unpaidBillsThisMonth = 0;
    for (const p of periods) {
      const loan = loanMap.get(String(p.loanId));
      if (!loan) continue;
      const row = {
        periodId: p._id,
        loanId: p.loanId,
        borrower: loan.borrowerId?.name,
        dueDate: p.periodEnd,
        owingPaise: p.interestDuePaise - p.interestPaidPaise,
        status: p.status,
      };
      if (p.periodEnd >= monthStart && p.periodEnd < nextMonthStart && row.owingPaise > 0) {
        interestDueThisMonthPaise += row.owingPaise;
        unpaidBillsThisMonth += 1;
      }
      if (p.periodEnd < today) overdue.push(row);
      else if (p.periodEnd <= weekEnd) upcoming.push(row);
      else later.push(row);
    }

    const all = netByType(payments);
    const month = netByType(payments.filter((p) => p.paymentDate >= monthStart && p.paymentDate <= today));
    res.json({
      outstandingPrincipalPaise: activeLoans.reduce((s, l) => s + l.outstandingPrincipalPaise, 0),
      activeLoans: activeLoans.length,
      interestCollectedAllTimePaise: all.interest,
      interestCollectedThisMonthPaise: month.interest,
      interestDueThisMonthPaise,
      unpaidBillsThisMonth,
      principalCollectedThisMonthPaise: month.principal,
      overduePaise: overdue.reduce((s, p) => s + p.owingPaise, 0),
      upcoming,
      later,
      overdue,
    });
  })
);

export default router;
