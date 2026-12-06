import { useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import Brand from './Brand.jsx';

export function Password({ hint, ...props }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return <div>
    <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-700">Password</label>
    <div className="relative">
      <input {...props} className="input pr-12" id={id} type={visible ? 'text' : 'password'} aria-describedby={hint ? id + '-hint' : undefined} />
      <button className="icon-btn absolute right-0 top-0 text-slate-500 hover:text-brand-600" type="button"
        onClick={() => setVisible(!visible)} aria-label={visible ? 'Hide password' : 'Show password'}>
        {visible ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
    {hint && <div id={id + '-hint'} className="mt-1.5 text-xs text-slate-500">{hint}</div>}
  </div>;
}

export default function AuthLayout({ children }) {
  return <main className="min-h-dvh bg-white md:grid md:grid-cols-[42%_1fr] xl:grid-cols-2">
    <div className="auth-art p-6 sm:p-10 md:sticky md:top-0 md:h-dvh xl:p-16"><Brand /></div>
    <div className="flex items-center justify-center px-6 py-10 sm:px-10">
      <div className="enter w-full max-w-sm">{children}</div>
    </div>
  </main>;
}
