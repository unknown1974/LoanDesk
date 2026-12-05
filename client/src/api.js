const TOKEN_KEY = 'loandesk_token';
const API_ORIGIN = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const getToken = () => localStorage.getItem(TOKEN_KEY);
let sessionToken = getToken();
export const setToken = (t) => {
  sessionToken = t;
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); }
};
const USER_KEY = 'loandesk_user';
export const getUser = () => { try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; } };
export const setUser = (u) => localStorage.setItem(USER_KEY, JSON.stringify(u));

// Discard open forms if another tab signs out or switches accounts.
window.addEventListener('storage', (event) => {
  if ((event.key === TOKEN_KEY || event.key === null) && getToken() !== sessionToken) window.location.reload();
});

export async function api(path, { method = 'GET', body } = {}) {
  const token = getToken();
  if (token !== sessionToken) throw new Error('Account changed. Refresh the page to continue.');
  const res = await fetch(`${API_ORIGIN}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (token !== getToken()) throw new Error('Account changed. Refresh the page to continue.');
  if (res.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/register')) {
    setToken(null);
    if (import.meta.env.VITE_ROUTER_MODE === 'hash') window.location.hash = '/login';
    else window.location.href = '/login';
  }
  if (!res.ok) {
    const err = new Error(data.details?.length ? `${data.error}: ${data.details.join('; ')}` : data.error || 'Request failed');
    err.status = res.status;
    throw err;
  }
  return data;
}
