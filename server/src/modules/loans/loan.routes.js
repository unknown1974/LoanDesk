import { Router } from 'express';
import { z } from 'zod';
import { Loan } from './loan.model.js';
import { Borrower } from '../borrowers/borrower.model.js';
import { InterestPeriod } from '../interest/interestPeriod.model.js';
import { Payment } from '../payments/payment.model.js';
import { rollLoan, rollCurrentLoan } from '../interest/interest.service.js';
import { editLoan, interestEditOptions } from './loanEdit.js';
import { loanWrite } from '../../config/database.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler, HttpError } from '../../utils/httpError.js';
import { audit } from '../auditLog.js';
import { scopeFilter } from '../../middleware/auth.js';
import { startOfDayUTC, todayIST } from '../../utils/dates.js';

const router = Router();

const optionalField = (value) => value === '' || value == null ? undefined : value;
const lendingDate = z.union([z.iso.date(), z.iso.datetime({ offset: true })])
  .transform(startOfDayUTC)
  .refine((date) => date <= todayIST(), 'Lending date cannot be in the future');
const monthlyRate = z.number().int().min(0).max(10000);
const fixedInterest = z.number().int().nonnegative();
const method = z.enum(['monthly', 'daily']);
const createBody = z.object({
  borrowerId: z.string().length(24),
  principalPaise: z.number().int().positive(),
  monthlyRateBps: z.preprocess(optionalField, monthlyRate.optional()),
  fixedInterestPaise: z.preprocess(optionalField, fixedInterest.optional()),
  interestMethod: method.default('monthly'),
  startDate: z.preprocess(optionalField, lendingDate.default(todayIST)),
  notes: z.string().max(1000).optional(),
}).refine((body) => body.fixedInterestPaise != null || body.monthlyRateBps != null, {
  path: ['monthlyRateBps'], message: 'Enter a monthly ROI or a fixed monthly interest amount',
});

const editBody = z.strictObject({
  borrowerId: createBody.shape.borrowerId.optional(),
  principalPaise: createBody.shape.principalPaise.optional(),
  startDate: lendingDate.optional(),
  notes: createBody.shape.notes,
  monthlyRateBps: monthlyRate.optional(),
  fixedInterestPaise: fixedInterest.optional(),
  interestMethod: method.optional(),
  interestTiming: z.enum(['original', 'next', 'unpaid']).optional(),
  periodId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  version: z.number().int().nonnegative().optional(),
  reviewedOn: z.iso.date().optional(),
}).refine((b) => Object.keys(b).some((key) => !['version', 'interestTiming', 'reviewedOn'].includes(key)), 'Choose a field to edit')
  .refine(b => !b.periodId || ((b.fixedInterestPaise != null || b.monthlyRateBps != null) &&
    b.interestTiming == null && b.startDate == null && b.principalPaise == null && b.borrowerId == null && b.notes == null),
  'A single-month correction accepts only interest terms');

function writeResponse(work, status = 200) {
  return asyncHandler(async (req, res) => {
    const result = await loanWrite((session) => work(req, session));
    res.status(status).json(result);
  });
}

async function withUnpaid(loans, scope) {
  const ids = loans.map((l) => l._id);
  const sums = await InterestPeriod.aggregate([
    { $match: { ...scope, loanId: { $in: ids }, status: { $ne: 'paid' } } },
    { $group: { _id: '$loanId', unpaid: { $sum: { $subtract: ['$interestDuePaise', '$interestPaidPaise'] } }, overdue: { $sum: { $cond: [{ $lt: ['$periodEnd', todayIST()] }, { $subtract: ['$interestDuePaise', '$interestPaidPaise'] }, 0] } } } },
  ]);
  const m = new Map(sums.map((s) => [String(s._id), s]));
  return loans.map((l) => ({ ...l, unpaidInterestPaise: m.get(String(l._id))?.unpaid || 0, overdueInterestPaise: m.get(String(l._id))?.overdue || 0 }));
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const filter = { ...scopeFilter(req) };
    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.borrowerId) filter.borrowerId = String(req.query.borrowerId);
    const loans = await Loan.find(filter).sort({ createdAt: -1 }).populate({ path: 'borrowerId', select: 'name phone', match: scopeFilter(req) }).populate('lenderId', 'name').lean();
    res.json(await withUnpaid(loans, scopeFilter(req)));
  })
);

router.post(
  '/',
  validate(createBody),
  writeResponse(async (req) => {
    const b = req.body;
    const borrower = await Borrower.findOne({ _id: b.borrowerId, ...scopeFilter(req) });
    if (!borrower) throw new HttpError(404, 'Borrower not found');
    const fixed = b.fixedInterestPaise != null;
    const terms = fixed ? { fixedInterestPaise: b.fixedInterestPaise } : { rateBps: b.monthlyRateBps };
    const loan = await Loan.create({
      lenderId: borrower.lenderId,
      borrowerId: b.borrowerId,
      originalPrincipalPaise: b.principalPaise,
      outstandingPrincipalPaise: b.principalPaise,
      monthlyRateBps: terms.rateBps,
      fixedInterestPaise: terms.fixedInterestPaise,
      interestMethod: fixed ? 'monthly' : b.interestMethod,
      startDate: b.startDate,
      notes: b.notes,
      rateHistory: [{ ...terms, method: fixed ? 'monthly' : b.interestMethod, effectiveFrom: b.startDate }],
    });
    await rollLoan(loan);
    await audit(req, 'create', 'loan', loan._id, { principalPaise: b.principalPaise, startDate: b.startDate, ...terms });
    return loan;
  }, 201)
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    let loan = await Loan.findOne({ _id: req.params.id, ...scopeFilter(req) });
    if (!loan) throw new HttpError(404, 'Loan not found');
    loan = await rollCurrentLoan(loan);
    const [borrower, periods, payments] = await Promise.all([
      Borrower.findOne({ _id: loan.borrowerId, ...scopeFilter(req) }).lean(),
      InterestPeriod.find({ ...scopeFilter(req), loanId: loan._id }).sort({ index: -1 }).lean(),
      Payment.find({ ...scopeFilter(req), loanId: loan._id }).sort({ paymentDate: -1, createdAt: -1 }).lean(),
    ]);
    if (!borrower) throw new HttpError(404, 'Borrower not found');
    const reversed = new Set(payments.filter((p) => p.type === 'reversal').map((p) => String(p.reversalOf)));
    const [withSums] = await withUnpaid([loan.toObject()], scopeFilter(req));
    res.json({
      loan: withSums,
      interestEdit: interestEditOptions(loan, periods, payments.length > 0),
      borrower,
      periods,
      payments: payments.map((p) => ({ ...p, reversed: reversed.has(String(p._id)) })),
    });
  })
);

// Rate changes apply to FUTURE periods only; calculated periods keep their snapshot.
router.patch(
  '/:id/rate',
  validate(z.object({ monthlyRateBps: monthlyRate })),
  writeResponse(async (req) => {
    const loan = await Loan.findOne({ _id: req.params.id, ...scopeFilter(req) });
    if (!loan) throw new HttpError(404, 'Loan not found');
    if (loan.status !== 'active') throw new HttpError(400, 'Loan is closed');
    await rollLoan(loan); // bring periods up to date at the OLD rate first
    const lastPeriod = await InterestPeriod.findOne({ loanId: loan._id, lenderId: loan.lenderId }).sort({ index: -1 });
    if (!loan.rateHistory.length) {
      loan.rateHistory.push({ rateBps: loan.monthlyRateBps, fixedInterestPaise: loan.fixedInterestPaise,
        method: loan.interestMethod, effectiveFrom: loan.startDate });
    }
    loan.fixedInterestPaise = undefined;
    loan.monthlyRateBps = req.body.monthlyRateBps;
    const effectiveFrom = lastPeriod.periodEnd;
    const lastChange = loan.rateHistory.at(-1);
    if (loan.rateHistory.length > 1 && lastChange.effectiveFrom?.getTime() === effectiveFrom.getTime()) {
      loan.rateHistory.pop();
    }
    loan.rateHistory.push({ rateBps: req.body.monthlyRateBps, method: loan.interestMethod, effectiveFrom });
    await loan.save();
    await audit(req, 'change_rate', 'loan', loan._id, { rateBps: req.body.monthlyRateBps });
    return loan;
  })
);

router.post('/:id/preview', validate(editBody), writeResponse((req, session) => editLoan(req, session, true)));
router.patch('/:id', validate(editBody), writeResponse(editLoan));

export default router;
