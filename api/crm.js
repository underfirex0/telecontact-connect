// CRM API. Every route except login needs a signed-in team member.
import { rest } from '../lib/db.js';
import { login, currentUser, loggedOut } from '../lib/auth.js';

export const STATUSES = ['NEW', 'ASSIGNED', 'CALL_ATTEMPTED', 'COMPANY_REACHED', 'COMPANY_ACCEPTED',
  'COMPANY_DECLINED', 'WAITING_PERMISSION', 'ROUTED_SELECTED', 'ROUTED_ALTERNATIVE',
  'PROSPECT_CONTACTED', 'CLOSED', 'UNREACHABLE', 'INVALID'];
const KINDS = ['NOTE', 'CALL', 'DISCLOSURE'];

function reply(status, data, cookies = []) {
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify(data), { status, headers });
}

const event = (lead_id, author, kind, body = '') =>
  rest('lead_events', { method: 'POST', body: { lead_id, author, kind, body } });

export async function GET(request) {
  try {
    const user = await currentUser(request);
    if (!user) return reply(401, { error: 'login' });
    const id = Number(new URL(request.url).searchParams.get('id'));
    if (!id) {
      const { rows } = await rest('leads?select=id,reference,status,company_name,intent,need,customer_name,share_with_others,created_at&order=created_at.desc&limit=500');
      return reply(200, { user: user.email, leads: rows }, user.cookies);
    }
    const lead = (await rest(`leads?id=eq.${id}`)).rows[0];
    if (!lead) return reply(404, { error: 'introuvable' }, user.cookies);
    await event(id, user.email, 'VIEW'); // who opened which personal data
    const [consents, messages, events] = await Promise.all([
      rest(`consent_events?conversation_id=eq.${lead.conversation_id}&order=created_at.asc`),
      rest(`messages?conversation_id=eq.${lead.conversation_id}&order=id.asc`),
      rest(`lead_events?lead_id=eq.${id}&kind=neq.VIEW&order=id.desc`),
    ]);
    return reply(200, { lead, consents: consents.rows, messages: messages.rows, events: events.rows }, user.cookies);
  } catch (error) {
    console.error('CRM read failed:', error.message);
    return reply(500, { error: 'Erreur serveur' });
  }
}

export async function POST(request) {
  try {
    if (!request.headers.get('content-type')?.startsWith('application/json')) return reply(415, { error: 'format' });
    const body = await request.json();
    if (body.action === 'login') {
      const s = await login(String(body.email ?? ''), String(body.password ?? ''));
      return s ? reply(200, { user: s.email }, s.cookies) : reply(401, { error: 'Email ou mot de passe refusé.' });
    }
    if (body.action === 'logout') return reply(200, {}, loggedOut());

    const user = await currentUser(request);
    if (!user) return reply(401, { error: 'login' });
    const id = Number(body.id);
    const lead = id && (await rest(`leads?id=eq.${id}`)).rows[0];
    if (!lead) return reply(404, { error: 'introuvable' }, user.cookies);
    const text = String(body.text ?? '').trim().slice(0, 1000);

    if (body.action === 'status' && STATUSES.includes(body.status)) {
      // Never record routing to other professionals without the visitor's opt-in.
      if (body.status === 'ROUTED_ALTERNATIVE' && !lead.share_with_others) {
        return reply(409, { error: "Le client n'a pas autorisé d'autres professionnels." }, user.cookies);
      }
      await rest(`leads?id=eq.${id}`, { method: 'PATCH', body: { status: body.status, updated_at: new Date().toISOString() } });
      await event(id, user.email, 'STATUS', body.status);
    } else if (body.action === 'event' && KINDS.includes(body.kind) && text) {
      await event(id, user.email, body.kind, text);
    } else {
      return reply(400, { error: 'Demande invalide' }, user.cookies);
    }
    return reply(200, {}, user.cookies);
  } catch (error) {
    console.error('CRM write failed:', error.message);
    return reply(500, { error: 'Erreur serveur' });
  }
}
