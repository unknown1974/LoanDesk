import { env } from '../../config/env.js';
import { Loan } from '../loans/loan.model.js';
import { Borrower } from '../borrowers/borrower.model.js';
import { InterestPeriod } from '../interest/interestPeriod.model.js';
import { rollAllActiveLoans } from '../interest/interest.service.js';
import { Notification } from './notification.model.js';
import { addDays, todayIST, formatDateLong } from '../../utils/dates.js';
import { formatINR } from '../../utils/money.js';

const running = new Set();

function reminder(loan, borrower, period, offset) {
  const owing = period.interestDuePaise - period.interestPaidPaise;
  return {
    userId: loan.lenderId,
    link: `/loans/${loan._id}`,
    title: offset === 0 ? `Interest due today: ${borrower.name}` : `Interest due in ${offset} day${offset === 1 ? '' : 's'}: ${borrower.name}`,
    message: `${formatINR(owing)} due on ${formatDateLong(period.periodEnd)}`,
    relatedLoanId: loan._id,
    periodId: period._id,
    offsetDays: offset,
  };
}

// Refresh reminders within the edit transaction, even if today's scheduled check already ran.
export async function refreshLoanReminders(loan, today) {
  const borrower = await Borrower.findOne({ _id: loan.borrowerId, lenderId: loan.lenderId });
  const keep = [];
  if (loan.status === 'active' && borrower?.status === 'active') {
    for (const offset of env.notifyDaysBefore) {
      const period = await InterestPeriod.findOne({
        lenderId: loan.lenderId, loanId: loan._id, status: { $ne: 'paid' }, periodEnd: addDays(today, offset),
      });
      if (!period) continue;
      const note = await Notification.findOneAndUpdate(
        { userId: loan.lenderId, periodId: period._id, offsetDays: offset },
        { ...reminder(loan, borrower, period, offset), readAt: null },
        { upsert: true, new: true }
      );
      keep.push(note._id);
    }
  }
  await Notification.deleteMany({ userId: loan.lenderId, relatedLoanId: loan._id, periodId: { $exists: true }, _id: { $nin: keep } });
}

// Creates in-app notifications for interest falling due in NOTIFY_DAYS_BEFORE days (default 3) and today.
// Safe to run many times a day: the unique index stops duplicates.
export async function runDueNotifications(today = todayIST(), scope = {}) {
  const key = scope.lenderId?.toString() ?? 'scheduled';
  if (running.has(key)) return { skipped: true };
  running.add(key);
  let created = 0;
  try {
    await rollAllActiveLoans(today, scope);
    for (const offset of env.notifyDaysBefore) {
      const dueDate = addDays(today, offset);
      const periods = await InterestPeriod.find({ ...scope, periodEnd: dueDate, status: { $ne: 'paid' } });
      for (const p of periods) {
        const loan = await Loan.findOne({ _id: p.loanId, lenderId: p.lenderId });
        if (!loan || loan.status !== 'active') continue;
        const borrower = await Borrower.findOne({ _id: loan.borrowerId, lenderId: loan.lenderId });
        if (!borrower || borrower.status !== 'active') continue;
        try {
          await Notification.create(reminder(loan, borrower, p, offset));
          created++;
        } catch (e) {
          if (e.code !== 11000) throw e; // already notified
        }
      }
    }
    return { created };
  } finally {
    running.delete(key);
  }
}
