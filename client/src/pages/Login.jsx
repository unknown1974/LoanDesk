import AuthLayout, { Password } from '../components/AuthLayout.jsx';
import { ArrowRight, ChevronRight, UserRound, BriefcaseBusiness } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, setToken, setUser } from '../api.js';
import { ErrorMsg, Field } from '../components/ui.jsx';

export default function Login() {
  const nav = useNavigate();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const { token, user } = await api('/auth/login', { method: 'POST', body: form });
      setToken(token);
      setUser(user);
      nav(user.role === 'borrower' ? '/portal' : '/');
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return <AuthLayout>
    <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Welcome back</h1>
    <p className="mb-7 mt-2 text-slate-500">Sign in to your LoanDesk account.</p>
    <form onSubmit={submit} className="space-y-5">
      <ErrorMsg>{error}</ErrorMsg>
      <Field label="Email"><input className="input" type="email" autoComplete="username" required value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></Field>
      <Password required autoComplete="current-password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} />
      <button className="btn min-h-12 w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<ArrowRight size={17} /></button>
    </form>
    <div className="my-6 flex items-center gap-4 text-sm text-slate-500"><hr className="flex-1" />New to LoanDesk?<hr className="flex-1" /></div>
    <div className="space-y-3">
      <Link className="auth-link" to="/register/borrower"><UserRound className="text-blue-600" size={19} />Request a borrower login<ChevronRight size={17} className="ml-auto" /></Link>
      <Link className="auth-link" to="/register/lender"><BriefcaseBusiness className="text-blue-600" size={19} />Request a lender account<ChevronRight size={17} className="ml-auto" /></Link>
    </div>
  </AuthLayout>;
}
