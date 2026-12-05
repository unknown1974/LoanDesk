import { Router } from 'express';
import mongoose from 'mongoose';
import { User } from '../auth/user.model.js';
import { requireRole } from '../../middleware/auth.js';
import { asyncHandler, HttpError } from '../../utils/httpError.js';
import borrowerRoutes from '../borrowers/borrower.routes.js';
import loanRoutes from '../loans/loan.routes.js';
import paymentRoutes from '../payments/payment.routes.js';
import reportRoutes from '../reports/report.routes.js';
import dashboardRoutes from '../dashboard/dashboard.routes.js';

export const portfolioRoutes = Router();
portfolioRoutes.use('/dashboard', dashboardRoutes);
portfolioRoutes.use('/borrowers', borrowerRoutes);
portfolioRoutes.use('/loans', loanRoutes);
portfolioRoutes.use('/payments', paymentRoutes);
portfolioRoutes.use('/reports', reportRoutes);

export const managedLenderRoutes = Router();
const availableLenders = { role: 'lender', status: { $in: ['approved', 'disabled'] } };
managedLenderRoutes.use(requireRole('superadmin'));
managedLenderRoutes.get('/', asyncHandler(async (_req, res) => {
  const lenders = await User.find(availableLenders).select('name email status').sort({ name: 1, email: 1 }).lean();
  res.json(lenders);
}));
managedLenderRoutes.use('/:lenderId', asyncHandler(async (req, _res, next) => {
  const id = req.params.lenderId;
  if (!mongoose.isObjectIdOrHexString(id)) throw new HttpError(404, 'Lender not found');
  const lender = await User.findOne({ _id: id, ...availableLenders }).select('name email').lean();
  if (!lender) throw new HttpError(404, 'Lender not found');
  req.portfolioLender = lender;
  next();
}), portfolioRoutes);
