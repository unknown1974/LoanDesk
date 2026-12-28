import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { usePortfolio } from '../components/PortfolioLayout.jsx';
import { inr, fmtDate, todayInputValue } from '../format.js';
import { ErrorMsg, Loading, PageTitle, Table, useLoad } from '../components/ui.jsx';

const reports = [
  { view: 'outstanding', label: 'Outstanding principal', endpoint: '/reports/outstanding' },
  { view: 'interest-collected', label: 'Interest collected', endpoint: '/reports/payments?type=interest' },
  { view: 'interest-due', label: 'Interest due', endpoint: '/reports/interest-due' },
  { view: 'principal-repaid', label: 'Principal repaid', endpoint: '/reports/payments?type=principal' },
  { view: 'annual', label: 'Annual collections' },
];
const monthName = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function LoanLink({ row }) {
  const { path } = usePortfolio();
  const label = row.borrower || 'Borrower unavailable';
  return row.loanId ? <Link className="font-semibold text-brand-600 hover:underline" to={path(`/loans/${row.loanId}`)}>{label}</Link> : label;
}

function PrincipalTable({ rows }) {
  return <Table head={['Borrower', 'Lending date', 'Amount lent', 'Principal repaid', 'Outstanding']} empty={!rows.length && 'No active loans.'}>
    {rows.map(row => <tr key={row.loanId}>
      <td className="td"><LoanLink row={row} /></td>
      <td className="td">{fmtDate(row.startDate)}</td>
      <td className="td">{inr(row.originalPrincipalPaise)}</td>
      <td className="td">{inr(row.originalPrincipalPaise - row.principalPaise)}</td>
      <td className="td font-semibold">{inr(row.principalPaise)}</td>
    </tr>)}
  </Table>;
}

function PaymentsTable({ rows }) {
  return <Table head={['Borrower', 'Payment date', 'Entry', 'Method', 'Reference', 'Amount']} empty={!rows.length && 'No payments recorded this month.'}>
    {rows.map(row => <tr key={row.paymentId}>
      <td className="td"><LoanLink row={row} />{row.startDate && <div className="text-xs text-slate-500">Lent {fmtDate(row.startDate)}</div>}</td>
      <td className="td">{fmtDate(row.paymentDate)}</td>
      <td className="td">{row.type === 'reversal' ? 'Reversal' : 'Payment'}</td>
      <td className="td capitalize">{row.method === 'upi' ? 'UPI' : row.method || '—'}</td>
      <td className="td">{row.reference || '—'}</td>
      <td className={'td font-semibold ' + (row.amountPaise < 0 ? 'text-red-700' : '')}>{row.amountPaise < 0 ? '−' + inr(-row.amountPaise) : inr(row.amountPaise)}</td>
    </tr>)}
  </Table>;
}

function DueTable({ rows }) {
  return <Table head={['Borrower', 'Period start', 'Due date', 'Interest billed', 'Interest paid', 'Still due']} empty={!rows.length && 'No unpaid interest due this month.'}>
    {rows.map(row => <tr key={row.periodId}>
      <td className="td"><LoanLink row={row} /></td>
      <td className="td">{fmtDate(row.periodStart)}</td>
      <td className="td">{fmtDate(row.dueDate)}</td>
      <td className="td">{inr(row.billedPaise)}</td>
      <td className="td">{inr(row.paidPaise)}</td>
      <td className="td font-semibold">{inr(row.owingPaise)}</td>
    </tr>)}
  </Table>;
}

function DetailReport({ report }) {
  const { request } = usePortfolio();
  const { data, loading, error } = useLoad(() => request(report.endpoint), [report.endpoint]);
  if (loading) return <Loading />;
  if (error) return <ErrorMsg>{error}</ErrorMsg>;
  const principal = report.view === 'outstanding';
  const due = report.view === 'interest-due';
  const count = data.rows.length;
  const unit = principal ? 'active loan' : due ? 'unpaid bill' : 'entry';
  const plural = unit === 'entry' ? 'entries' : unit + 's';
  return <section aria-label={report.label}>
    <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="font-bold">{report.label}</h2>
        <p className="mt-1 text-sm text-slate-600">{data.monthStart && monthName.format(new Date(data.monthStart)) + ' · '}{count} {count === 1 ? unit : plural}</p>
      </div>
      <div className="amount">{inr(principal ? data.totalPrincipalPaise : data.totalPaise)}</div>
    </header>
    {principal ? <PrincipalTable rows={data.rows} /> : due ? <DueTable rows={data.rows} /> : <PaymentsTable rows={data.rows} />}
  </section>;
}

function AnnualCollections() {
  const { request } = usePortfolio();
  const [year, setYear] = useState(() => Number(todayInputValue().slice(0, 4)));
  const { data, loading, error } = useLoad(() => request(`/reports/collections?year=${year}`), [year]);
  return <section>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-bold">Annual collections · {year}</h2>
      <div className="flex gap-2">
        <button className="btn-secondary" aria-label="Previous year" onClick={() => setYear(year - 1)}><ChevronLeft size={16} /></button>
        <button className="btn-secondary" aria-label="Next year" onClick={() => setYear(year + 1)}><ChevronRight size={16} /></button>
      </div>
    </div>
    <ErrorMsg>{error}</ErrorMsg>
    {loading ? <Loading /> : data && <Table head={['Month', 'Interest collected', 'Principal repaid']}>
      {data.months.map(m => <tr key={m.month}><td className="td">{months[m.month - 1]}</td><td className="td">{inr(m.interestPaise)}</td><td className="td">{inr(m.principalPaise)}</td></tr>)}
      <tr className="bg-slate-50 font-semibold"><td className="td">Total</td><td className="td">{inr(data.totalInterestPaise)}</td><td className="td">{inr(data.totalPrincipalPaise)}</td></tr>
    </Table>}
  </section>;
}

export default function Reports() {
  const { view = 'outstanding' } = useParams();
  const { path } = usePortfolio();
  const report = reports.find(item => item.view === view);
  if (!report) return <Navigate replace to={path('/reports')} />;
  return <div>
    <PageTitle>Reports</PageTitle>
    <nav className="tabs mb-5" aria-label="Reports">
      {reports.map(item => <Link key={item.view} to={path('/reports/' + item.view)}
        aria-current={item === report ? 'page' : undefined}>{item.label}</Link>)}
    </nav>
    {view === 'annual' ? <AnnualCollections /> : <DetailReport key={view} report={report} />}
  </div>;
}
