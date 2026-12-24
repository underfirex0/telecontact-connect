// Team login with Supabase Auth. Only emails listed in CRM_EMAILS get in.
const base = () => process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = () => process.env.SUPABASE_SERVICE_ROLE_KEY;

async function call(path, { token, body } = {}) {
  const res = await fetch(`${base()}/auth/v1/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { apikey: key(), Authorization: `Bearer ${token || key()}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return res.ok ? res.json() : null;
}

const allowed = (email) => (process.env.CRM_EMAILS ?? '')
  .toLowerCase().split(',').map((e) => e.trim()).filter(Boolean)
  .includes(String(email ?? '').toLowerCase());

const cookie = (name, value, age) =>
  `${name}=${value}; Max-Age=${age}; Path=/api; HttpOnly; Secure; SameSite=Strict`;

const session = (s) => [cookie('tc_at', s.access_token, 3600), cookie('tc_rt', s.refresh_token, 7 * 86400)];

export const loggedOut = () => [cookie('tc_at', '', 0), cookie('tc_rt', '', 0)];

export async function login(email, password) {
  const s = await call('token?grant_type=password', { body: { email, password } });
  return s && allowed(s.user?.email) ? { email: s.user.email, cookies: session(s) } : null;
}

export async function currentUser(request) {
  const jar = Object.fromEntries((request.headers.get('cookie') ?? '').split(';').map((c) => c.trim().split('=')));
  if (jar.tc_at) {
    const user = await call('user', { token: jar.tc_at });
    if (user) return allowed(user.email) ? { email: user.email, cookies: [] } : null;
  }
  if (jar.tc_rt) {
    const s = await call('token?grant_type=refresh_token', { body: { refresh_token: jar.tc_rt } });
    if (s && allowed(s.user?.email)) return { email: s.user.email, cookies: session(s) };
  }
  return null;
}
