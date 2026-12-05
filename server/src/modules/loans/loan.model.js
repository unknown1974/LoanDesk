import mongoose from 'mongoose';

const rateHistorySchema = new mongoose.Schema(
  { rateBps: Number, fixedInterestPaise: Number, method: String, effectiveFrom: Date, changedAt: { type: Date, default: Date.now } },
  { _id: false }
);

const loanSchema = new mongoose.Schema(
  {
    lenderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    borrowerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Borrower', required: true, index: true },
    originalPrincipalPaise: { type: Number, required: true, min: 1 },
    outstandingPrincipalPaise: { type: Number, required: true, min: 0 },
    monthlyRateBps: { type: Number, min: 0, required() { return this.fixedInterestPaise == null; } },
    fixedInterestPaise: { type: Number, min: 0, validate: Number.isSafeInteger },
    interestMethod: { type: String, enum: ['monthly', 'daily'], default: 'monthly' },
    rateHistory: [rateHistorySchema],
    startDate: { type: Date, required: true },
    nextDueDate: { type: Date, default: null }, // earliest unpaid interest due date
    status: { type: String, enum: ['active', 'closed'], default: 'active', index: true },
    notes: { type: String, default: '' },
  },
  { timestamps: true, optimisticConcurrency: true }
);

export const Loan = mongoose.model('Loan', loanSchema);
