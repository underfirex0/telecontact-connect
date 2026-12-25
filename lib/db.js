// Minimal Supabase access over its REST API, with the server-only key.
export async function rest(path, { method = 'GET', body, prefer } = {}) {
  const base = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const res = await fetch(`${base}/rest/v1/${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(prefer && { Prefer: prefer }) },
    body: body && JSON.stringify(body),
  });
  if (res.status === 409) return { conflict: true, rows: [] };
  // Never log the response body: it can contain personal data.
  if (!res.ok) throw new Error(`database ${method} ${path.split('?')[0]} ${res.status}`);
  const raw = await res.text();
  return { rows: raw ? JSON.parse(raw) : [] };
}

// Supabase returns at most 1000 rows per request, so read in pages.
export async function all(path) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = (await rest(`${path}${path.includes('?') ? '&' : '?'}limit=1000&offset=${offset}`)).rows;
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

export const one = async (path) => (await rest(path)).rows[0] ?? null;
export const insert = async (table, row) => (await rest(table, { method: 'POST', body: row, prefer: 'return=representation' })).rows[0];
export const update = async (path, row) => (await rest(path, { method: 'PATCH', body: row, prefer: 'return=representation' })).rows;
export const remove = (path) => rest(path, { method: 'DELETE' });

const q = encodeURIComponent;
const back = 'return=representation';

export const db = {
  async claim(id) {
    return !(await rest('processed_messages', { method: 'POST', body: { id } })).conflict;
  },
  release: (id) => remove(`processed_messages?id=eq.${q(id)}`),
  getConversation: (wa) => one(`conversations?wa_number=eq.${q(wa)}`),
  // Fails if another request changed the conversation in the meantime.
  async saveConversation(previous, next) {
    const row = { ...next, updated_at: new Date().toISOString(), version: (previous?.version ?? 0) + 1 };
    const res = previous
      ? await rest(`conversations?wa_number=eq.${q(previous.wa_number)}&version=eq.${previous.version}`, { method: 'PATCH', body: row, prefer: back })
      : await rest('conversations', { method: 'POST', body: row, prefer: back });
    if (res.conflict || !res.rows.length) throw new Error('conversation changed');
  },
  async createLead(lead) {
    const res = await rest('leads', { method: 'POST', body: lead, prefer: back });
    if (!res.conflict) return res.rows[0];
    return one(`leads?conversation_id=eq.${lead.conversation_id}`);
  },
  addConsent: (row) => rest('consent_events', { method: 'POST', body: row }),
  addMessage: (conversation_id, direction, body, extra = {}) =>
    rest('messages', { method: 'POST', body: { conversation_id, direction, body, ...extra } }),
  deleteMessages: (id) => remove(`messages?conversation_id=eq.${id}`),
  saveSession: (row) => rest('sessions', { method: 'POST', body: row, prefer: 'resolution=merge-duplicates' }),
};
