import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { usePortfolio } from '../components/PortfolioLayout.jsx';
import { inr, fmtDate, monthlyInterestLabel } from '../format.js';
import { BorrowerForm } from './Borrowers.jsx';
import { ErrorMsg, Loading, PageTitle, Stat, Table, Badge, useLoad } from '../components/ui.jsx';

export default function BorrowerDetail() {
  const { request, path } = usePortfolio();
  const { id } = useParams();
  const [editing, setEditing] = useState(false);
  const { data, error, loading, reload } = useLoad(() => request(`/reports/statement/${id}`), [id]);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorMsg>{error}</ErrorMsg>;
  const { borrower: b, loans, payments, totals } = data;
  const loanLabel = Object.fromEntries(loans.map((l, i) => [l._id, `Loan ${i + 1}`]));

  return (
    <div>
      <PageTitle action={<div className="flex gap-2 print:hidden"><button className="btn-secondary" onClick={() => window.print()}>Print statement</button><button className="btn-secondary" onClick={() => setEditing(true)}>Edit</button></div>}>{b.name}</PageTitle>
      {editing && <BorrowerForm id={id} initial={b} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
      <div className="card mb-4 text-sm">
        <div><a href={"tel:" + b.phone} className="font-semibold text-brand-600">{b.phone}</a> {b.address && <>· {b.address}</>}</div>
        <div className="mt-1"><Badge status={b.status} /></div>
        {b.notes && <div className="mt-1">{b.notes}</div>}
      </div>
      <div className="grid gap-3 min-[460px]:grid-cols-2 xl:grid-cols-4">
        <Stat label="Principal outstanding" value={inr(totals.outstandingPrincipalPaise)} />
        <Stat label="Interest unpaid" value={inr(totals.interestUnpaidPaise)} />
        <Stat label="Interest paid" value={inr(totals.interestPaidPaise)} />
        <Stat label="Principal repaid" value={inr(totals.principalRepaidPaise)} />
      </div>
      <h2 className="mb-2 mt-6 font-semibold">Loans</h2>
      <Table head={['Loan', 'Lending date', 'Original', 'Outstanding', 'Interest / month', 'Status']}>
        {loans.map((l) => (
          <tr key={l._id}>
            <td className="td"><Link className="text-brand-600 hover:underline" to={path(`/loans/${l._id}`)}>{loanLabel[l._id]}</Link></td>
            <td className="td">{fmtDate(l.startDate)}</td>
            <td className="td">{inr(l.originalPrincipalPaise)}</td>
            <td className="td">{inr(l.outstandingPrincipalPaise)}</td>
            <td className="td">{monthlyInterestLabel(l)}</td>
            <td className="td"><Badge status={l.status} /></td>
          </tr>
        ))}
      </Table>
      <h2 className="mb-2 mt-6 font-semibold">Statement</h2>
      <Table head={['Date', 'Loan', 'Type', 'Amount', 'Note']} empty={payments.length === 0 ? 'No payments yet.' : null}>
        {payments.map((p) => (
          <tr key={p._id}>
            <td className="td">{fmtDate(p.paymentDate)}</td>
            <td className="td">{loanLabel[p.loanId]}</td>
            <td className="td"><Badge status={p.type} /></td>
            <td className="td font-medium">{p.type === 'reversal' ? '−' : ''}{inr(p.amountPaise)}</td>
            <td className="td text-slate-500">{p.note || p.reference}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}
