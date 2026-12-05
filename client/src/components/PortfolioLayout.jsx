import { Link, Outlet, useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { api, getUser } from '../api.js';
import { ErrorMsg, Loading, useLoad } from './ui.jsx';

export const portfolioHome = (id) => id ? `/lenders/${id}` : '/';
export function portfolioPath(id, path) {
  if (!id) return path;
  const home = portfolioHome(id);
  return path === '/' ? home : home + path;
}
export const usePortfolio = () => useOutletContext();

export default function PortfolioLayout() {
  const { lenderId } = useParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const user = getUser();
  const admin = user.role === 'superadmin';
  const lenders = useLoad(() => admin ? api('/lenders') : Promise.resolve([]), [admin]);
  const owner = lenderId ? lenders.data?.find((lender) => lender._id === lenderId) : user;
  const path = (suffix) => portfolioPath(lenderId, suffix);
  const request = (suffix, options) => api(path(suffix), options);

  return (
    <>
      <section className="card mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 break-words">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Lending portfolio</div>
          <div className="text-lg font-semibold text-slate-900">{lenderId ? owner?.name || owner?.email || 'Managed lender' : 'My lending'}</div>
          {owner && <div className="text-sm text-slate-600">{lenderId ? owner.email : user.name || user.email}{owner.status === 'disabled' && ' (login disabled)'}</div>}
        </div>
        {admin && <label className="w-full min-w-0 text-sm font-medium text-slate-700 sm:w-80 print:hidden">
          Switch portfolio
          <select className="input mt-1" value={lenderId || ''} onChange={(e) => navigate(portfolioHome(e.target.value))}>
            <option value="">My lending</option>
            {lenderId && !owner && <option value={lenderId}>Managed lender</option>}
            {lenders.data?.map((lender) => <option key={lender._id} value={lender._id}>{lender.name} ({lender.email}){lender.status === 'disabled' && ' - login disabled'}</option>)}
          </select>
        </label>}
      </section>
      {lenders.error && <ErrorMsg>{lenders.error} <button className="underline" onClick={lenders.reload}>Retry lender list</button></ErrorMsg>}
      {lenderId && lenders.loading ? <Loading /> : lenderId && !owner ? (
        <ErrorMsg>This portfolio is unavailable. <Link className="underline" to="/">Return to My lending</Link></ErrorMsg>
      ) : <Outlet key={pathname} context={{ path, request }} />}
    </>
  );
}
