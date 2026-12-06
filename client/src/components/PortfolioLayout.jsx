import { Link, Outlet, useLocation, useOutletContext, useParams } from 'react-router-dom';
import { api, getUser } from '../api.js';
import { ErrorMsg, Loading } from './ui.jsx';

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
  const { lenders } = useOutletContext();
  const user = getUser();
  const owner = lenderId ? lenders.data?.find((lender) => lender._id === lenderId) : user;
  const path = (suffix) => portfolioPath(lenderId, suffix);
  const request = (suffix, options) => api(path(suffix), options);

  return (
    <>
      {owner && <div className="mb-5 hidden print:block">LoanDesk · {owner.name || owner.email} · {owner.email}</div>}
      {lenders.error && <ErrorMsg>{lenders.error} <button className="underline" onClick={lenders.reload}>Retry lender list</button></ErrorMsg>}
      {lenderId && lenders.loading ? <Loading /> : lenderId && !owner ? (
        <ErrorMsg>This portfolio is unavailable. <Link className="underline" to="/">Return to My lending</Link></ErrorMsg>
      ) : <Outlet key={pathname} context={{ path, request }} />}
    </>
  );
}
