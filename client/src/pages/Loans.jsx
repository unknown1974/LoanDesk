import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { usePortfolio } from '../components/PortfolioLayout.jsx';
import { inr, fmtDate, isoDate, monthlyInterestLabel, toPaise, pctToBps, todayInputValue } from '../format.js';
import { ErrorMsg, Field, Loading, PageTitle, Table, Badge, useLoad } from '../components/ui.jsx';

export function LoanForm({ borrowers, loan, hasPayments, interestEdit, period, reconcile, onSaved, onCancel }) {
  const { request, path } = usePortfolio();
  const nav = useNavigate();
  const initialRate = period ? period.rateBps : loan?.monthlyRateBps;
  const initialFixed = period ? (period.method === 'fixed' ? period.interestDuePaise : null) : loan?.fixedInterestPaise;
  const [form, setForm] = useState(() => ({
    borrowerId: loan?.borrowerId ?? '',
    principal: loan ? String(loan.originalPrincipalPaise / 100) : '',
    ratePct: initialRate != null ? String(initialRate / 100) : '',
    fixedInterest: initialFixed != null ? String(initialFixed / 100) : '',
    interestMethod: (period ? period.method : loan?.interestMethod) === 'daily' ? 'daily' : 'monthly',
    startDate: loan ? isoDate(loan.startDate) : null,
    interestTiming: reconcile ? 'unpaid' : '',
    notes: loan?.notes ?? '',
  }));
  const fixed = form.fixedInterest !== '';
  const today = todayInputValue();
  const closed = loan?.status === 'closed';
  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const terms = fixed
    ? { fixedInterestPaise: toPaise(form.fixedInterest) }
    : { monthlyRateBps: pctToBps(form.ratePct), interestMethod: form.interestMethod };
  const interestChanged = loan && (terms.fixedInterestPaise !== loan.fixedInterestPaise ||
    terms.monthlyRateBps !== loan.monthlyRateBps || (!fixed && terms.interestMethod !== loan.interestMethod));
  const showTiming = !period && interestEdit?.editableCount > 0 && (interestChanged || interestEdit.differingCount > 0);
  const timing = showTiming ? form.interestTiming || (interestChanged ? 'unpaid' : 'next') : 'next';
  const submit = async (e) => {
    e.preventDefault(); setError('');
    if (busy) return;
    setBusy(true);
    const formElement = e.currentTarget;
    try {
      const body = period ? { periodId: period._id, ...terms } : {
        startDate: form.startDate || undefined,
        notes: form.notes,
        ...(!closed && { borrowerId: form.borrowerId, principalPaise: toPaise(form.principal), ...terms }),
      };
      if (loan) {
        body.version = loan.__v ?? 0;
        if (!period) body.interestTiming = timing;
        const url = `/loans/${loan._id}`;
        if (!review) {
          setReview(await request(url + '/preview', { method: 'POST', body }));
        } else {
          await request(url, { method: 'PATCH', body: { ...body, reviewedOn: review.reviewedOn } });
          if (formElement.isConnected) onSaved();
        }
      } else {
        const created = await request('/loans', { method: 'POST', body });
        if (formElement.isConnected) nav(path(`/loans/${created._id}`));
      }
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="card mb-4 space-y-4">
      <ErrorMsg>{error}</ErrorMsg>
      {closed && <p className="text-sm text-slate-600">This loan is closed. You can correct the lending date and notes.</p>}
      <fieldset disabled={busy || Boolean(review)} className="grid gap-3 sm:grid-cols-2">
        {!closed && !period && <>
          <Field label="Borrower" hint={hasPayments ? 'Linked to recorded payments.' : undefined}>
            <select className="input" required disabled={hasPayments} value={form.borrowerId} onChange={set('borrowerId')}>
              <option value="">Select…</option>
              {borrowers.map((b) => <option key={b._id} value={b._id}>{b.name} ({b.phone})</option>)}
            </select>
          </Field>
          <Field label={loan ? 'Original principal (₹)' : 'Principal (₹)'}><input className="input" required type="number" min="0.01" step="0.01" value={form.principal} onChange={set('principal')} /></Field>
        </>}
        {!period && <Field label={loan ? 'Lending date' : 'Lending date (optional)'} hint={loan ? 'Monthly due dates follow this date.' : 'Defaults to today in India. Monthly due dates follow the day you lent the money.'}>
          <input className="input" type="date" required={Boolean(loan)} max={today} value={form.startDate ?? today} onChange={set('startDate')} />
        </Field>}
        {!closed && <>
          <Field label="Fixed monthly interest (₹, optional)" hint={period ? 'Leave blank to use ROI for this month.' : 'Leave blank to use ROI. An entered amount repeats each month, even after partial principal repayments.'}>
            <input className="input" type="number" min="0" step="0.01" placeholder="Use monthly ROI" value={form.fixedInterest} onChange={set('fixedInterest')} />
          </Field>
          {!fixed && <>
            <Field label="Monthly interest rate (ROI %)"><input className="input" required type="number" min="0" max="100" step="0.01" value={form.ratePct} onChange={set('ratePct')} /></Field>
            <Field label="Calculation method" hint="Monthly uses the opening balance. Daily adjusts for the days in the period on a 30-day basis.">
              <select className="input" value={form.interestMethod} onChange={set('interestMethod')}><option value="monthly">Monthly</option><option value="daily">Daily</option></select>
            </Field>
          </>}
          {showTiming && <Field label="Apply interest change">
            <select className="input" value={timing} onChange={set('interestTiming')}>
              <option value="next">From the next billing period</option>
              <option value="unpaid">Unpaid months and future periods</option>
            </select>
          </Field>}
          {loan && <p className="text-sm text-slate-600 sm:col-span-2">{period ? 'This edit applies only to the selected month.'
            : 'A month locks when an interest payment is recorded against it, including a partial payment.'}</p>}
        </>}
        {!period && <div className="sm:col-span-2"><Field label="Notes"><textarea className="input" rows={2} maxLength={1000} value={form.notes} onChange={set('notes')} /></Field></div>}
      </fieldset>
      {review && <section className="rounded-lg bg-brand-50 p-3 text-sm" aria-live="polite">
        <h2 className="mb-2 font-semibold">After saving</h2>
        {review.periodChanges?.map(p => <div key={p.index}>Due {fmtDate(p.periodEnd)} · {inr(p.beforePaise)} → {inr(p.afterPaise)}</div>)}
        {!review.periodChanges?.length && !period && review.firstInterestAfterPaise != null && <div>First billing period interest · {inr(review.firstInterestAfterPaise)}</div>}
        <div>Outstanding principal · {inr(review.outstandingPrincipalPaise)}</div>
        <div>Unpaid interest · {inr(review.unpaidInterestPaise)}</div>
        <div>Next unpaid due date · {fmtDate(review.nextDueDate)}</div>
        <div>Billing periods · {review.periodCount}</div>
        {review.interestFrom && <div>New interest terms start · {fmtDate(review.interestFrom)}</div>}
        {review.status !== loan.status && <div>Loan status · {review.status}</div>}
      </section>}
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} className="btn">{review ? 'Save changes' : loan ? 'Review changes' : 'Create loan'}</button>
        {review && <button disabled={busy} type="button" className="btn-secondary" onClick={() => setReview(null)}>Back to editing</button>}
        <button disabled={busy} type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export default function Loans() {
  const { request, path } = usePortfolio();
  const [status, setStatus] = useState('active');
  const [adding, setAdding] = useState(Boolean(useLocation().state?.create));
  const { data, error, loading } = useLoad(() => request(`/loans?status=${status}`), [status]);
  const borrowers = useLoad(() => request('/borrowers?status=active'));
  return (
    <div>
      <PageTitle action={<button className="btn" onClick={() => setAdding(true)}>+ New loan</button>}>Loans</PageTitle>
      {adding && borrowers.data?.length === 0 && <div className="card mb-4">Add an active borrower before creating a loan. <Link className="font-semibold text-brand-600 underline" to={path('/borrowers')} state={{ create: true }}>Add borrower</Link></div>}
      {adding && borrowers.data?.length > 0 && <LoanForm borrowers={borrowers.data} onCancel={() => setAdding(false)} />}
      <div className="tabs mb-4">
        {['active', 'closed'].map((s) => <button key={s} onClick={() => setStatus(s)} aria-pressed={status === s}>{s[0].toUpperCase() + s.slice(1)}</button>)}
      </div>
      <ErrorMsg>{error || borrowers.error}</ErrorMsg>
      {loading && !data ? <Loading /> : (
        <Table head={['Borrower', 'Lending date', 'Outstanding', 'Interest / month', 'Interest unpaid', 'Next due']} empty={data?.length === 0 ? 'No loans here yet.' : null}>
          {data?.map((l) => (
            <tr key={l._id}>
              <td className="td"><Link className="font-medium text-brand-600 hover:underline" to={path(`/loans/${l._id}`)}>{l.borrowerId?.name}</Link></td>
              <td className="td">{fmtDate(l.startDate)}</td>
              <td className="td">{inr(l.outstandingPrincipalPaise)}</td>
              <td className="td">{monthlyInterestLabel(l)}</td>
              <td className="td">{inr(l.unpaidInterestPaise)} {l.overdueInterestPaise > 0 && <Badge status="failed">overdue</Badge>}</td>
              <td className="td">{fmtDate(l.nextDueDate)}</td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}
