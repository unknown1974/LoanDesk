import Brand from './Brand.jsx';
import { Outlet, useNavigate } from 'react-router-dom';
import { getUser, setToken } from '../api.js';

export default function PortalLayout() {
  const nav = useNavigate();
  const user = getUser();
  return (
    <div className="min-h-screen">
      <header className="bg-[#101f38]">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <Brand />
          <div className="ml-auto mr-5 hidden text-sm text-slate-200 sm:block">{user?.name || user?.email}</div>
          <button className="btn-secondary" onClick={() => { setToken(null); nav('/login'); }}>Log out</button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8 enter"><Outlet /></main>
    </div>
  );
}
