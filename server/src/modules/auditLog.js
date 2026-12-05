import mongoose from 'mongoose';
import { scopeFilter } from '../middleware/auth.js';

const auditLogSchema = new mongoose.Schema(
  {
    lenderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    actor: { type: String, required: true },
    action: { type: String, required: true },
    entity: { type: String, required: true },
    entityId: { type: mongoose.Schema.Types.ObjectId },
    meta: { type: mongoose.Schema.Types.Mixed },
    timestamp: { type: Date, default: Date.now, index: true },
  },
  { versionKey: false }
);

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);

export async function audit(req, action, entity, entityId, meta) {
  try {
    const portfolio = ['borrower', 'loan', 'payment'].includes(entity) ? scopeFilter(req) : {};
    await AuditLog.create({ ...portfolio, actor: req.user?.email || 'system', action, entity, entityId, meta });
  } catch (e) {
    console.error('Audit log failed', e.message);
  }
}
