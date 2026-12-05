import { Link } from 'react-router-dom';
import { usePortfolio } from '../components/PortfolioLayout.jsx';
import { inr, fmtDate } from '../format.js';
import { ErrorMsg, Loading, PageTitle, Stat, Table, Badge, useLoad } from '../components/ui.jsx';

function DueTable({ rows, empty }) {
  const { path } = usePortfolio();
  return (
    <Table head={['Borrower', 'Due date', 'Interest due', 'Status']} empty={rows.length === 0 ? empty : null}>
      {rows.map((r) => (
        <tr key={r.periodId}>
          <td className="td"><Link className="text-brand-600 hover:underline" to={path(`/loans/${r.loanId}`)}>{r.borrower}</Link></td>
          <td className="td">{fmtDate(r.dueDate)}</td>
          <td className="td font-medium">{inr(r.owingPaise)}</td>
          <td className="td"><Badge status={r.status} /></td>
        </tr>
      ))}
    </Table>
  );
}

export default function Dashboard() {
  const { request } = usePortfolio();
  const { data, error, loading } = useLoad(() => request('/dashboard'));
  if (loading) return <Loading />;
  if (error) return <ErrorMsg>{error}</ErrorMsg>;
  return (
    <div>
      <PageTitle>Dashboard</PageTitle>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Stat label="Outstanding principal" value={inr(data.outstandingPrincipalPaise)} />
        <Stat label="Active loans" value={data.activeLoans} />
        <Stat label="Principal repaid this month" value={inr(data.principalCollectedThisMonthPaise)} />
        <Stat label="Interest collected this month" value={inr(data.interestCollectedThisMonthPaise)} />
        <Stat label="Interest collected all time" value={inr(data.interestCollectedAllTimePaise)} />
        <Stat label="Overdue interest" value={inr(data.overduePaise)} tone={data.overduePaise ? 'red' : undefined} />
      </div>
      <h2 className="mb-2 mt-6 font-semibold text-red-700">Overdue</h2>
      <DueTable rows={data.overdue} empty="Nothing overdue." />
      <h2 className="mb-2 mt-6 font-semibold">Due today and in the next 7 days</h2>
      <DueTable rows={data.upcoming} empty="No interest falling due this week." />
      {data.later?.length > 0 && <>
        <h2 className="mb-2 mt-6 font-semibold">Due after 7 days</h2>
        <DueTable rows={data.later} />
      </>}
    </div>
  );
}
