// Telecontact Connect - WhatsApp webhook.
import crypto from 'node:crypto';
import { start, prompt, step, confirmation, needOf } from '../lib/flow.js';
import { db, one, all, update, rest } from '../lib/db.js';
import { send, payload } from '../lib/whatsapp.js';

export { payload };
const DAY = 24 * 60 * 60 * 1000;

// Meta calls this once to verify the webhook URL.
export async function GET(request) {
  const q = new URL(request.url).searchParams;
  const ok = q.get('hub.mode') === 'subscribe' &&
    process.env.VERIFY_TOKEN &&
    q.get('hub.verify_token') === process.env.VERIFY_TOKEN;
  return new Response(ok ? q.get('hub.challenge') : 'Forbidden', { status: ok ? 200 : 403 });
}

export async function POST(request) {
  const raw = Buffer.from(await request.arrayBuffer());
  if (!validSignature(raw, request.headers.get('x-hub-signature-256'))) {
    return new Response('Invalid signature', { status: 401 });
  }
  const body = JSON.parse(raw.toString('utf8'));
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      // Ignore events for any other number.
      if (value.metadata?.phone_number_id !== process.env.PHONE_NUMBER_ID) continue;
      // Delivery receipts: sent, delivered, read, failed.
      for (const s of value.statuses ?? []) await delivery(s).catch((e) => console.error('Status failed:', e.message));
      for (const message of value.messages ?? []) {
        // Safety lock: answer only the listed tester numbers.
        if (!message.from || !isAllowed(message.from)) continue;
        // Meta can deliver the same message twice.
        if (!(await db.claim(message.id))) continue;
        try {
          await handle(message);
        } catch (error) {
          console.error('Processing failed:', error.message);
          await db.release(message.id);
          return new Response('Retry', { status: 500 }); // Meta will send it again.
        }
      }
    }
  }
  return new Response('OK');
}

// ALLOWED_NUMBERS: comma-separated, with country code. Empty means nobody, * means everybody.
function isAllowed(from) {
  const list = (process.env.ALLOWED_NUMBERS ?? '').trim();
  return list === '*' || list.split(',').map((n) => n.replace(/\D/g, '')).filter(Boolean).includes(from);
}

function validSignature(raw, header) {
  if (!header || !process.env.APP_SECRET) return false;
  const expected = 'sha256=' +
    crypto.createHmac('sha256', process.env.APP_SECRET).update(raw).digest('hex');
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const RANK = { sent: 1, delivered: 2, read: 3, failed: 4 };
async function delivery({ id, status }) {
  if (!id || !RANK[status]) return;
  // Receipts can arrive out of order, so never go backwards.
  const lower = Object.keys(RANK).filter((k) => RANK[k] < RANK[status]);
  await rest(`messages?wa_id=eq.${encodeURIComponent(id)}&or=(status.is.null,status.in.(${lower.join(',')}))`,
    { method: 'PATCH', body: { status } });
}

const norm = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// The directory company with this exact name (accents, capitals and punctuation aside).
// Two with the same name: the one in the client's city, otherwise the team decides.
async function inDirectory(name, city) {
  const same = (await all('companies?active=is.true&select=id,name,city')).filter((c) => norm(c.name) === norm(name));
  const found = same.length > 1 ? same.filter((c) => city && norm(c.city) === norm(city)) : same;
  return found.length === 1 ? { company: found[0].name, companyId: found[0].id } : null;
}

// Which company the pre-written message is about: by its reference first, otherwise by its name.
async function detect(text) {
  const ref = /r[ée]f[ée]rence\s*:\s*([A-Z0-9]{9})\b/i.exec(text ?? '')?.[1]?.toUpperCase();
  const click = ref && (await one(`clicks?ref=eq.${ref}`));
  if (click && Date.parse(click.expires_at) > Date.now()) {
    const company = await one(`companies?id=eq.${click.company_id}&active=is.true`);
    if (company) return { ref, company: company.name, companyId: company.id };
  }
  const written = /je\s+souhaite\s+contacter\s+(.+?)\s+via\s+telecontact/i.exec(text ?? '')?.[1];
  const name = written?.replace(/[*_~`]/g, '').trim().slice(0, 80);
  if (!name) return null;
  return (await inDirectory(name)) ?? { company: name };
}

async function handle(message) {
  const reply = message.interactive?.button_reply ?? message.interactive?.list_reply;
  const input = { button: reply?.id, text: message.text?.body };
  const wa = message.from;
  const shown = reply?.title ?? input.text ?? `[${message.type}]`;
  const saved = await db.getConversation(wa);
  const link = await detect(input.text);
  const restart = /^(nouvelle|recommencer)$/i.test((input.text ?? '').trim());
  // The same pre-written message sent twice.
  const repeated = link && saved && (link.ref ? link.ref === saved.data.ref : norm(link.company) === norm(saved.data.company));
  const finished = saved && ['DONE', 'CLOSED'].includes(saved.state);

  // STOP after a request was submitted: withdraw it, and keep the record of what was agreed.
  if (saved?.state === 'DONE' && /^stop$/i.test((input.text ?? '').trim())) {
    const now = new Date().toISOString();
    const [lead] = await update(`leads?conversation_id=eq.${saved.id}`, { stopped_at: now, client_msg_at: now });
    if (lead) await rest('lead_events', { method: 'POST', body: { lead_id: lead.id, author: 'client', kind: 'STOP', body: 'Le client a écrit STOP' } });
    await db.addMessage(saved.id, 'IN', shown);
    const out = `C'est noté. Nous arrêtons le traitement de votre demande${lead ? ' ' + lead.reference : ''} : vos informations ne seront plus transmises.`;
    const waId = await send(wa, { type: 'text', body: out });
    if (waId) await db.addMessage(saved.id, 'OUT', out, { wa_id: waId }).catch(() => {});
    return;
  }

  // A person from the team is handling this chat: the assistant stays silent.
  if (saved?.data.human && !restart && (!link || repeated)) {
    await db.addMessage(saved.id, 'IN', shown);
    await db.saveConversation(saved, { wa_number: wa, id: saved.id, state: saved.state, data: saved.data });
    await update(`leads?conversation_id=eq.${saved.id}`, { client_msg_at: new Date().toISOString() });
    return;
  }

  const quiet = saved ? Date.now() - Date.parse(saved.updated_at) : 0;
  const fresh = !saved || restart ||
    (link && (!repeated || (finished && !link.ref))) ||
    // A client writing a few days after a registered request is asking about it: keep it and tell the team.
    quiet > (saved.state === 'DONE' ? 7 * DAY : DAY);

  let id = saved?.id;
  let result;
  if (fresh) {
    // NOUVELLE keeps the company that came from a listing. Without any, it is asked at the end.
    const known = restart && saved?.data.company && !saved.data.typed
      ? { company: saved.data.company, ...(saved.data.companyId && { companyId: saved.data.companyId }) } : null;
    const { company, companyId, ref } = link ?? known ?? {};
    id = crypto.randomUUID();
    const conv = start(wa, company, { ...(companyId && { companyId }), ...(ref && { ref }) });
    result = { ...conv, out: [prompt(conv)] };
    if (ref) await update(`clicks?ref=eq.${ref}`, { used_at: new Date().toISOString() });
  } else if (repeated && !finished) {
    result = { state: saved.state, data: saved.data, out: [prompt(saved)] };
  } else {
    result = step(saved, input);
    // A company name typed by the client: match it with the directory before asking consent.
    if (saved.state === 'COMPANY' && result.state === 'CONSENT') {
      const match = await inDirectory(result.data.company, result.data.city);
      if (match) {
        Object.assign(result.data, match);
        result.out = [prompt(result)];
      }
    }
  }

  if (result.consent) await db.addConsent({ conversation_id: id, wa_number: wa, ...result.consent });
  if (result.createLead) {
    const d = result.data;
    const lead = await db.createLead({
      conversation_id: id, company_id: d.companyId ?? null, company_name: d.company, intent: d.intent,
      need: needOf(d), details: d, customer_name: d.name, contact_phone: d.phone, wa_number: wa,
      share_with_others: d.others,
    });
    result.data = { ...d, reference: lead.reference };
    result.out = [confirmation(d, lead.reference)];
  }
  await db.saveConversation(saved, { wa_number: wa, id, state: result.state, data: result.data });
  await track(id, result);

  // After a refusal or STOP, keep no transcript.
  if (result.refused) await db.deleteMessages(id);
  else await db.addMessage(id, 'IN', shown);
  // A message after the request was registered: tell the team.
  if (saved?.state === 'DONE' && !fresh) await update(`leads?conversation_id=eq.${id}`, { client_msg_at: new Date().toISOString() });

  for (const out of result.out) {
    const waId = await send(wa, out);
    if (waId && !result.refused) await db.addMessage(id, 'OUT', out.body, { wa_id: waId }).catch(() => {});
  }
}

// Statistics must never stop a conversation.
async function track(id, { state, data, consent }) {
  const asked = ['CONSENT', 'OTHERS', 'DONE'].includes(state);
  await db.saveSession({
    id, company_name: data.company ?? '', company_id: data.companyId ?? null,
    ...(data.intent && { intent: data.intent }),
    ...((asked || consent) && { asked_consent: true }),
    ...(consent?.kind === 'SELECTED_COMPANY' && { consent: consent.granted }),
    ...(state === 'DONE' && { completed: true }),
  }).catch((e) => console.error('Statistics failed:', e.message));
}
