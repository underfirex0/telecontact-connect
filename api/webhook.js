// Telecontact Connect - WhatsApp webhook.
import crypto from 'node:crypto';
import { start, prompt, step, confirmation, needOf } from '../lib/flow.js';
import { db, one, update, rest } from '../lib/db.js';
import { send, payload } from '../lib/whatsapp.js';

export { payload };
const DAY = 24 * 60 * 60 * 1000;

const NO_LISTING = `Bonjour et bienvenue sur Telecontact.ma !

Pour contacter une entreprise, merci d'utiliser le bouton WhatsApp sur sa fiche Telecontact.ma.

Service de mise en relation opéré par EDICOM.`;
const EXPIRED = `Ce lien a expiré. Merci de revenir sur la fiche de l'entreprise sur Telecontact.ma et d'appuyer de nouveau sur le bouton WhatsApp.`;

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
        if (!isAllowed(message.from)) continue;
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

// Finds the company behind the reference in the pre-filled message.
async function referral(text) {
  const ref = /r[ée]f[ée]rence\s*:\s*([A-Z0-9]{9})\b/i.exec(text ?? '')?.[1]?.toUpperCase();
  if (!ref) return null;
  const click = await one(`clicks?ref=eq.${ref}`);
  if (!click || Date.parse(click.expires_at) < Date.now()) return { ref, expired: true };
  const company = await one(`companies?id=eq.${click.company_id}&active=is.true`);
  return company ? { ref, company: company.name, companyId: company.id } : { ref, expired: true };
}

async function handle(message) {
  const reply = message.interactive?.button_reply ?? message.interactive?.list_reply;
  const input = { button: reply?.id, text: message.text?.body };
  const wa = message.from;
  const shown = reply?.title ?? input.text ?? `[${message.type}]`;
  const saved = await db.getConversation(wa);
  const ref = await referral(input.text);
  const restart = /^(nouvelle|recommencer)$/i.test((input.text ?? '').trim());
  const sameRef = ref && saved?.data.ref === ref.ref;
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
  if (saved?.data.human && !restart && (!ref || sameRef)) {
    await db.addMessage(saved.id, 'IN', shown);
    await db.saveConversation(saved, { wa_number: wa, id: saved.id, state: saved.state, data: saved.data });
    await update(`leads?conversation_id=eq.${saved.id}`, { client_msg_at: new Date().toISOString() });
    return;
  }

  const stale = saved && Date.now() - Date.parse(saved.updated_at) > DAY;
  // A client writing days after a registered request is asking about it: keep it, and tell the team.
  const fresh = !saved || restart || (ref && !sameRef) || (stale && saved.state !== 'DONE') ||
    // The test company was renamed after the last request.
    (finished && testCompany() && !saved.data.companyId && saved.data.company !== testCompany());

  let id = saved?.id;
  let result;
  if (fresh) {
    if (ref?.expired) return void (await send(wa, { type: 'text', body: EXPIRED }));
    const target = ref ??
      (saved?.data.companyId ? { company: saved.data.company, companyId: saved.data.companyId }
        : testCompany() ? { company: testCompany() } : null);
    if (!target) return void (await send(wa, { type: 'text', body: NO_LISTING }));
    id = crypto.randomUUID();
    const conv = start(wa, target.company, {
      ...(target.companyId && { companyId: target.companyId }), ...(target.ref && { ref: target.ref }),
    });
    result = { ...conv, out: [prompt(conv)] };
    if (target.ref) await update(`clicks?ref=eq.${target.ref}`, { used_at: new Date().toISOString() });
  } else if (sameRef && !finished) {
    result = { state: saved.state, data: saved.data, out: [prompt(saved)] }; // pre-filled message sent twice
  } else {
    result = step(saved, input);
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
    id, company_name: data.company, company_id: data.companyId ?? null,
    ...(data.intent && { intent: data.intent }),
    ...((asked || consent) && { asked_consent: true }),
    ...(consent?.kind === 'SELECTED_COMPANY' && { consent: consent.granted }),
    ...(state === 'DONE' && { completed: true }),
  }).catch((e) => console.error('Statistics failed:', e.message));
}

const testCompany = () => process.env.TEST_COMPANY || '';
