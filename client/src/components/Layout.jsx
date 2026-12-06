import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { Bell, BriefcaseBusiness, Calculator, CalendarDays, ChartColumn, ChevronDown, LayoutGrid, LogOut, Menu, Settings, ShieldCheck, Users, Wallet, X } from 'lucide-react';
import { api, getUser, setToken } from '../api.js';
import { portfolioHome, portfolioPath } from './PortfolioLayout.jsx';
import { useLoad } from './ui.jsx';
import Brand from './Brand.jsx';

const sections = {
  Portfolio: [['/', 'Dashboard', LayoutGrid], ['/borrowers', 'Borrowers', Users], ['/loans', 'Loans', Wallet], ['/calculator', 'Calculator', Calculator], ['/reports', 'Reports', ChartColumn]],
  Manage: [['/accounts', 'Accounts', ShieldCheck], ['/settings', 'Settings', Settings]],
};

export default function Layout() {
  const nav = useNavigate();
  const user = getUser();
  const name = user.name || user.email;
  const admin = user.role === 'superadmin';
  const { pathname } = useLocation();
  const id = useMatch('/lenders/:lenderId/*')?.params.lenderId;
  const globalPage = sections.Manage.find(([url]) => pathname.replace(/\/$/, '') === url);
  const picker = admin && !globalPage;
  const lenders = useLoad(() => picker ? api('/lenders') : Promise.resolve([]), [picker]);
  const owner = lenders.data?.find((item) => item._id === id);
  const drawer = useRef(null);
  const bell = useRef(null);
  const [notes, setNotes] = useState({ items: [], unread: 0 });
  const [open, setOpen] = useState(false);

  const load = () => api('/notifications').then(setNotes).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, []);

  useEffect(() => {
    if (!open) return;
    const outside = (e) => { if (!bell.current?.parentElement.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  const markAll = async () => { await api('/notifications/read-all', { method: 'POST' }); load(); };
  const checkNow = async () => { await api('/notifications/check', { method: 'POST' }); load(); };
  const logout = () => { setToken(null); nav('/login'); };


  useEffect(() => {
    drawer.current.close();
    setOpen(false);
    window.scrollTo(0, 0);
  }, [pathname]);
  useEffect(() => {
    const wide = matchMedia('(min-width: 1024px)');
    const close = () => { if (wide.matches) drawer.current.close(); };
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, []);

  const sidebar = <div className="flex min-h-full flex-col p-4">
    <div className="flex items-center justify-between px-2 py-3"><Brand />
      <button className="icon-btn lg:hidden" aria-label="Close menu" onClick={() => drawer.current.close()}><X /></button>
    </div>
    <nav>
      {Object.entries(sections).map(([heading, links]) => <div key={heading} className="my-7 space-y-1">
        <div className="mb-3 px-3 text-[11px] font-semibold uppercase tracking-widest text-slate-400">{heading}</div>
        {links.map(([url, label, Icon]) => <NavLink key={url} end={url === '/'}
          to={heading === 'Portfolio' ? portfolioPath(id, url) : url}
          onClick={() => drawer.current.close()}
          className={({ isActive }) => 'nav-item ' + (isActive ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white')}>
          <Icon size={19} />{label}
        </NavLink>)}
      </div>)}
    </nav>
    <div className="mt-auto flex items-center gap-2.5 border-t border-white/10 pt-5">
      <span className="avatar">{name[0]}</span>
      <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold" title={name}>{name}</div>
        <div className="text-xs text-slate-400">{admin ? 'Super admin' : 'Lender'}</div>
      </div>
      <button className="icon-btn hover:bg-white/10" title="Log out" aria-label="Log out" onClick={logout}><LogOut size={18} /></button>
    </div>
  </div>;

  return <div className="min-h-screen lg:pl-56 print:!pl-0">
    <aside className="sidebar fixed inset-y-0 left-0 hidden w-56 lg:block print:!hidden">{sidebar}</aside>
    <dialog ref={drawer} className="sidebar drawer" aria-label="Navigation"
      onClick={e => { if (e.target === drawer.current) drawer.current.close(); }}>{sidebar}</dialog>
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white print:hidden">
      <div className="workspace flex items-center gap-2 py-3 sm:gap-4">
        <button className="icon-btn lg:hidden" onClick={() => drawer.current.showModal()} aria-label="Open menu"><Menu /></button>
        <BriefcaseBusiness size={20} className="hidden text-brand-600 sm:block" />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-medium text-slate-500">{globalPage ? 'Manage' : id ? 'Managed portfolio' : 'Lending portfolio'}</div>
          {picker ? <div className="relative flex w-fit max-w-full items-center gap-2 rounded focus-within:ring-2 focus-within:ring-blue-500">
            <span className="truncate font-semibold">{id ? owner?.name || owner?.email || 'Managed lender' : 'My lending'}</span>
            <ChevronDown size={16} />
            <select aria-label="Switch portfolio" className="absolute inset-x-0 -top-4 h-11 w-full cursor-pointer opacity-0" value={id || ''} onChange={e => nav(portfolioHome(e.target.value))}>
              <option value="">My lending</option>
              {id && !owner && <option value={id}>Managed lender</option>}
              {lenders.data?.map(l => <option key={l._id} value={l._id}>{l.name} ({l.email}){l.status === 'disabled' && ' · login disabled'}</option>)}
            </select>
          </div> : <strong>{globalPage?.[1] || 'My lending'}</strong>}
          {owner && <div className="text-xs text-slate-600">{owner.email}{owner.status === 'disabled' && ' · login disabled'}</div>}
        </div>
        <div className="hidden items-center gap-2 text-sm text-slate-600 sm:flex"><CalendarDays size={17} />{new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</div>
        <div className="relative"
          onKeyDown={e => { if (e.key === 'Escape') { setOpen(false); bell.current.focus(); } }}>
          <button ref={bell} className="icon-btn border border-slate-200 hover:bg-slate-50" onClick={() => { bell.current.focus(); setOpen(!open); }} aria-expanded={open} aria-label="My notifications">
            <Bell size={19} />{notes.unread > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1.5 text-xs text-white">{notes.unread}</span>}
          </button>
          {open && (
            <div className="enter absolute right-0 top-14 w-96 max-w-[90vw] rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
              <div className="flex flex-wrap gap-2 items-center justify-between px-2 py-1 text-sm font-semibold">
                My notifications
                <span className="space-x-3"><button className="text-xs font-normal text-brand-600" onClick={checkNow}>Check now</button><button className="text-xs font-normal text-brand-600" onClick={markAll}>Mark all read</button></span>
              </div>
              <div className="max-h-[65dvh] overflow-y-auto">
                {notes.items.length === 0 && <div className="p-3 text-sm text-slate-500">No notifications yet.</div>}
                {notes.items.map((n) => (
                  <Link key={n._id} to={n.link || (n.relatedLoanId ? `/loans/${n.relatedLoanId}` : '/')} onClick={() => { setOpen(false); api(`/notifications/${n._id}/read`, { method: 'POST' }).then(load); }} className={`block rounded-lg px-2 py-2 text-sm hover:bg-slate-50 ${n.readAt ? 'text-slate-500' : 'bg-brand-50'}`}>
                    <div className="font-medium">{n.title}</div>
                    <div className="text-xs">{n.message}</div>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
    <main className="workspace enter py-6 sm:py-8" key={pathname}><Outlet context={{ lenders }} /></main>
  </div>;
}
