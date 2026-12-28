import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { usePortfolio } from '../components/PortfolioLayout.jsx';
import { inr, fmtDate, isoDate, bpsToPct, monthlyInterestLabel, toPaise, todayInputValue } from '../format.js';
import { LoanForm } from './Loans.jsx';
import { openReceipt } from '../receipt.js';
import { ErrorMsg, Field, Loading, PageTitle, Stat, Table, Badge, useLoad } from '../components/ui.jsx';

function PaymentForm({ loanId, lendingDate, onDone }) {
  const { request } = usePortfolio();
  const [form, setForm] = useState({ type: 'interest', amount: '', paymentDate: todayInputValue(), method: 'cash', reference: '', note: '' });
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setError('');
    try {
      await request('/payments', { method: 'POST', body: { loanId, type: form.type, amountPaise: toPaise(form.amount), paymentDate: form.paymentDate, method: form.method, reference: form.reference, note: form.note } });
      setForm({ ...form, amount: '', reference: '', note: '' });
      onDone();
    } catch (err) { setError(err.message); }
  };
  return (
    <form onSubmit={submit} className="card grid gap-3 sm:grid-cols-3">
      <div className="sm:col-span-3 font-semibold">Record a payment</div>
      <div className="sm:col-span-3"><ErrorMsg>{error}</ErrorMsg></div>
      <Field label="Type"><select className="input" value={form.type} onChange={set('type')}><option value="interest">Interest</option><option value="principal">Principal repayment</option></select></Field>
      <Field label="Amount (₹)"><input className="input" required type="number" min="0.01" step="0.01" value={form.amount} onChange={set('amount')} /></Field>
      <Field label="Date"><input className="input" required type="date" min={isoDate(lendingDate)} max={todayInputValue()} value={form.paymentDate} onChange={set('paymentDate')} /></Field>
      <Field label="Method"><select className="input" value={form.method} onChange={set('method')}>{['cash', 'upi', 'bank', 'cheque', 'other'].map((m) => <option key={m}>{m}</option>)}</select></Field>
      <Field label="Reference"><input className="input" value={form.reference} onChange={set('reference')} placeholder="UPI ref / cheque no." /></Field>
      <Field label="Note"><input className="input" value={form.note} onChange={set('note')} /></Field>
      <div className="sm:col-span-3"><button className="btn">Save payment</button></div>
    </form>
  );
}

function EditLoan({ data, edit, onDone }) {
  const { request } = usePortfolio();
  const { loan, borrower, payments } = data;
  const canChangeBorrower = !edit.period && loan.status === 'active' && !payments.length;
  const options = useLoad(() => canChangeBorrower ? request('/borrowers?status=active') : Promise.resolve([]));
  const borrowers = [borrower, ...(options.data || []).filter((b) => b._id !== borrower._id)];
  return (
    <>
      <PageTitle>{edit.period ? 'Edit interest due ' + fmtDate(edit.period.periodEnd) : 'Edit loan'} · {borrower.name}</PageTitle>
      <ErrorMsg>{options.error}</ErrorMsg>
      <LoanForm loan={loan} borrowers={borrowers} hasPayments={payments.length > 0} interestEdit={data.interestEdit}
        period={edit.period} reconcile={edit.reconcile} onCancel={onDone} onSaved={onDone} />
    </>
  );
}

export default function LoanDetail() {
  const { request, path } = usePortfolio();
  const { id } = useParams();
  const { data, error, loading, reload } = useLoad(() => request(`/loans/${id}`), [id]);
  const [actionError, setActionError] = useState('');
  const [editing, setEditing] = useState(false);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorMsg>{error}</ErrorMsg>;
  const { loan, borrower, periods, payments } = data;
  if (editing) return <EditLoan data={data} edit={editing} onDone={() => { setEditing(false); reload(); }} />;

  const reverse = async (p) => {
    const reason = window.prompt(`Reverse this ${p.type} payment of ${inr(p.amountPaise)}? Enter a reason:`);
    if (!reason) return;
    setActionError('');
    try { await request(`/payments/${p._id}/reverse`, { method: 'POST', body: { reason } }); reload(); } catch (e) { setActionError(e.message); }
  };

  return (
    <div className="space-y-4">
      <PageTitle action={<div className="flex items-center gap-2">
        <Badge status={loan.status} />
        <button className="btn-secondary whitespace-nowrap print:hidden" disabled={loading} onClick={() => { setActionError(''); setEditing({}); }}>Edit loan</button>
      </div>}>
        <Link className="text-brand-600 hover:underline" to={path(`/borrowers/${borrower._id}`)}>{borrower.name}</Link> · loan
      </PageTitle>
      <ErrorMsg>{actionError}</ErrorMsg>
      <div className="grid gap-3 min-[460px]:grid-cols-2 xl:grid-cols-4">
        <Stat label="Principal outstanding" value={inr(loan.outstandingPrincipalPaise)} />
        <Stat label="Interest unpaid" value={inr(loan.unpaidInterestPaise)} tone={loan.overdueInterestPaise ? 'red' : undefined} />
        <Stat label="Interest / month" value={monthlyInterestLabel(loan)} />
        <Stat label="Next due" value={fmtDate(loan.nextDueDate)} />
      </div>
      <div className="card text-sm text-slate-600">
        Lent {inr(loan.originalPrincipalPaise)} on {fmtDate(loan.startDate)} · {loan.fixedInterestPaise != null ? 'Fixed monthly interest' : `${loan.interestMethod} calculation`}
        {loan.notes && <p className="mt-2 whitespace-pre-wrap break-words">{loan.notes}</p>}
        {loan.rateHistory?.length > 1 && <div className="mt-1">Interest history · {loan.rateHistory.map((r) => `${monthlyInterestLabel(r)} (${fmtDate(r.effectiveFrom)})`).join(' → ')}</div>}
      </div>

      {loan.status === 'active' && <PaymentForm loanId={id} lendingDate={loan.startDate} onDone={reload} />}

      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Interest periods</h2>
          {data.interestEdit?.differingCount > 0 && <button className="btn-secondary print:hidden" disabled={loading}
            onClick={() => setEditing({ reconcile: true })}>Apply {monthlyInterestLabel(loan)} to unpaid months</button>}
        </div>
        <Table head={['Period', 'Due', 'Opening principal', 'Basis', 'Interest', 'Paid', 'Status', 'Action']}>
          {periods.map((p) => (
            <tr key={p._id}>
              <td className="td">{fmtDate(p.periodStart)} – {fmtDate(p.periodEnd)}</td>
              <td className="td">{fmtDate(p.periodEnd)}</td>
              <td className="td">{inr(p.openingPrincipalPaise)}</td>
              <td className="td">{p.method === 'fixed' ? 'Fixed' : bpsToPct(p.rateBps)}</td>
              <td className="td">{inr(p.interestDuePaise)}</td>
              <td className="td">{inr(p.interestPaidPaise)}</td>
              <td className="td"><Badge status={p.status} /></td>
              <td className="td">{loan.status === 'active' && !p.interestPaidPaise &&
                <button className="text-brand-600 hover:underline print:hidden" disabled={loading}
                  aria-label={'Edit interest due ' + fmtDate(p.periodEnd)} onClick={() => setEditing({ period: p })}>Edit month</button>}</td>
            </tr>
          ))}
        </Table>
      </div>

      <div>
        <h2 className="mb-2 font-semibold">Payment history</h2>
        <Table head={['Date', 'Type', 'Amount', 'Method', 'Note', '']} empty={payments.length === 0 ? 'No payments recorded.' : null}>
          {payments.map((p) => (
            <tr key={p._id} className={p.reversed ? 'text-slate-400 line-through' : ''}>
              <td className="td">{fmtDate(p.paymentDate)}</td>
              <td className="td"><Badge status={p.type} /></td>
              <td className="td font-medium">{p.type === 'reversal' ? '−' : ''}{inr(p.amountPaise)}</td>
              <td className="td">{p.method || ''}</td>
              <td className="td">{p.note || p.reference}</td>
              <td className="td whitespace-nowrap no-underline">
                <button className="text-brand-600 hover:underline" onClick={() => openReceipt(p._id, request).catch((e) => setActionError(e.message))}>Receipt</button>
                {p.type !== 'reversal' && !p.reversed && <button className="ml-3 text-red-600 hover:underline" onClick={() => reverse(p)}>Reverse</button>}
              </td>
            </tr>
          ))}
        </Table>
      </div>

    </div>
  );
}
