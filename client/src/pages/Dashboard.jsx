import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ChartNoAxesCombined, Plus, Users, Wallet, ArrowDownLeft, ArrowUpRight, CalendarClock } from 'lucide-react';
import { usePortfolio } from '../components/PortfolioLayout.jsx';
import { inr, fmtDate, todayInputValue, isoDate } from '../format.js';
import { ErrorMsg, Loading, PageTitle, Table, Badge, useLoad } from '../components/ui.jsx';

function Metric({ to, icon: Icon, label, amount, detail, index, iconColor }) {
  return <Link to={to} aria-label={`View report: ${label}`}
    className={'metric card block transition-shadow hover:shadow-md hover:ring-1 hover:ring-blue-300 ' + (!index ? 'highlight' : '')} style={{ '--i': index }}>
    <div className="flex items-center gap-3 text-sm font-medium">
      <div className={'grid size-9 place-content-center rounded-xl ' + iconColor}><Icon size={19} /></div>{label}
      <ArrowUpRight aria-hidden="true" size={16} className="ml-auto opacity-65" />
    </div>
    <div className="amount mt-4 sm:text-[26px]">{inr(amount)}</div>
    <div className={'mt-1.5 text-sm ' + (index ? 'text-slate-500' : 'text-blue-50')}>{detail}</div>
  </Link>;
}

function InterestBreakdown({ groups }) {
  const total = groups.reduce((sum, g) => sum + g.amount, 0);
  const cut1 = total ? 100 * groups[0].amount / total : 0;
  const cut2 = total ? cut1 + 100 * groups[1].amount / total : 0;
  const ring = total ? `conic-gradient(${groups[0].color} 0% ${cut1}%, ${groups[1].color} ${cut1}% ${cut2}%, ${groups[2].color} ${cut2}% 100%)` : '#e6ecf5';
  return <section className="card xl:col-start-2 xl:row-start-1">
    <h2 className="font-bold">Unpaid interest</h2>
    <div className="mt-4 flex items-center gap-5 xl:flex-col">
      <div aria-hidden="true" className="due-ring grid size-16 shrink-0 place-items-center rounded-full xl:size-36" style={{ background: ring }}>
        <div className="grid size-3/4 place-content-center rounded-full bg-white text-slate-500"><CalendarClock size={24} /></div>
      </div>
      <div className="amount">{inr(total)}</div>
    </div>
    <dl className="mt-5 space-y-3 border-t border-slate-100 pt-4 text-sm">
      {groups.map(g => <div className="flex flex-wrap items-center justify-between gap-x-2" key={g.label}>
        <dt className="flex items-center gap-2 text-slate-600"><i className="size-2 rounded-full" style={{ background: g.color }} />{g.label}</dt>
        <dd className={'font-semibold tabular-nums ' + (g.key === 'overdue' && g.amount ? 'text-red-700' : '')}>{inr(g.amount)}</dd>
      </div>)}
    </dl>
  </section>;
}

export default function Dashboard() {
  const { request, path } = usePortfolio();
  const schedule = useRef(null);
  const [filter, setFilter] = useState('all');
  const { data, error, loading } = useLoad(() => request('/dashboard'));
  if (loading) return <Loading />;
  if (error) return <ErrorMsg>{error}</ErrorMsg>;

  const groups = [
    { key: 'overdue', label: 'Overdue', color: '#e45768' },
    { key: 'upcoming', label: 'Next 7 days', color: '#2563eb' },
    { key: 'later', label: 'Later', color: '#13a69a' },
  ].map(g => ({ ...g, amount: (data[g.key] || []).reduce((sum, r) => sum + r.owingPaise, 0) }));
  const rows = groups.filter(g => filter === 'all' || g.key === filter)
    .flatMap(g => (data[g.key] || []).map(row => ({ ...row, group: g.key })));
  const today = todayInputValue();
  return (
    <div>
      <PageTitle action={<div className="flex flex-wrap gap-2">
        <Link className="btn-secondary" to={path('/borrowers')} state={{ create: true }}><Users size={16} />Add borrower</Link>
        <Link className="btn" to={path('/loans')} state={{ create: true }}><Plus size={17} />New loan</Link>
      </div>}>Dashboard</PageTitle>
      <button type="button" className="mb-4 flex items-center gap-2 text-sm font-semibold text-brand-600 xl:hidden"
        onClick={() => {
          schedule.current.focus({ preventScroll: true });
          schedule.current.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        }}>
        <ArrowDown size={16} />View due dates{data.overdue.length > 0 && <span className="rounded-full bg-red-100 px-2 py-1 text-xs text-red-800">{data.overdue.length} overdue</span>}
      </button>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 xl:gap-5">
        <Metric to={path('/reports/outstanding')} index={0} icon={Wallet} iconColor="bg-white/20" label="Outstanding principal" amount={data.outstandingPrincipalPaise}
          detail={data.activeLoans + (data.activeLoans === 1 ? ' active loan' : ' active loans')} />
        <Metric to={path('/reports/interest-collected')} index={1} icon={ChartNoAxesCombined} iconColor="bg-teal-50 text-teal-700" label="Interest collected this month" amount={data.interestCollectedThisMonthPaise}
          detail={inr(data.interestCollectedAllTimePaise) + ' collected to date'} />
        <Metric to={path('/reports/interest-due')} index={2} icon={CalendarClock} iconColor="bg-amber-50 text-amber-700" label="Interest due this month" amount={data.interestDueThisMonthPaise}
          detail={data.unpaidBillsThisMonth === 0 ? 'No unpaid bills' : data.unpaidBillsThisMonth + (data.unpaidBillsThisMonth === 1 ? ' unpaid bill' : ' unpaid bills')} />
        <Metric to={path('/reports/principal-repaid')} index={3} icon={ArrowDownLeft} iconColor="bg-violet-50 text-violet-700" label="Principal repaid" amount={data.principalCollectedThisMonthPaise} detail="Collected this month" />
      </div>
      <div className="mt-5 grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(270px,30%)]">
        <InterestBreakdown groups={groups} />
        <section ref={schedule} tabIndex={-1} className="card schedule xl:col-start-1 xl:row-start-1">
          <h2 className="mb-4 font-bold">Interest schedule</h2>
          <div className="tabs mb-4" role="group" aria-label="Filter due dates">
            {[{ key: 'all', label: 'All' }, ...groups].map(g =>
              <button key={g.key} aria-pressed={filter === g.key} onClick={() => setFilter(g.key)}>{g.label}</button>
            )}
          </div>
          <Table key={filter} head={['Borrower', 'Due date', 'Interest due', 'Status']} empty={!rows.length && 'No unpaid interest in this period.'}>
            {rows.map(r => <tr key={r.periodId}>
              <td className="td"><Link className="flex items-center gap-2 font-semibold text-brand-600 hover:underline" to={path('/loans/' + r.loanId)}>
                <span className="avatar hidden md:inline-grid" aria-hidden="true">{r.borrower?.[0]}</span>{r.borrower}
              </Link></td>
              <td className="td">{fmtDate(r.dueDate)}{r.group === 'overdue' ? <div className="text-xs font-semibold text-red-700">Overdue</div> :
                isoDate(r.dueDate) === today && <div className="text-xs font-semibold text-blue-700">Due today</div>}</td>
              <td className="td font-semibold">{inr(r.owingPaise)}</td>
              <td className="td"><Badge status={r.status} /></td>
            </tr>)}
          </Table>
        </section>
      </div>
    </div>
  );
}
