// Telecontact Connect - WhatsApp webhook.
import crypto from 'node:crypto';
import { start, prompt, step, confirmation, needOf } from '../lib/flow.js';
import { db } from '../lib/db.js';

const GRAPH = 'https://graph.facebook.com/v25.0';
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

// ALLOWED_NUMBERS: comma-separated, with country code. Empty means nobody.
function isAllowed(from) {
  return (process.env.ALLOWED_NUMBERS ?? '')
    .split(',')
    .map((n) => n.replace(/\D/g, ''))
    .filter(Boolean)
    .includes(from);
}

function validSignature(raw, header) {
  if (!header || !process.env.APP_SECRET) return false;
  const expected = 'sha256=' +
    crypto.createHmac('sha256', process.env.APP_SECRET).update(raw).digest('hex');
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function handle(message) {
  const reply = message.interactive?.button_reply ?? message.interactive?.list_reply;
  const input = { button: reply?.id, text: message.text?.body };
  const wa = message.from;
  const saved = await db.getConversation(wa);
  const finished = saved && ['DONE', 'CLOSED'].includes(saved.state);
  const fresh = !saved ||
    Date.now() - Date.parse(saved.updated_at) > DAY ||
    /^(nouvelle|recommencer)$/i.test((input.text ?? '').trim()) ||
    (finished && saved.data.company !== company());

  let id = saved?.id;
  let result;
  if (fresh) {
    id = crypto.randomUUID();
    const conv = start(wa, company());
    result = { ...conv, out: [prompt(conv)] };
  } else {
    result = step(saved, input);
  }

  if (result.consent) await db.addConsent({ conversation_id: id, wa_number: wa, ...result.consent });
  if (result.createLead) {
    const d = result.data;
    const lead = await db.createLead({
      conversation_id: id, company_name: d.company, intent: d.intent, need: needOf(d), details: d,
      customer_name: d.name, contact_phone: d.phone, wa_number: wa, share_with_others: d.others,
    });
    result.data = { ...d, reference: lead.reference };
    result.out = [confirmation(d, lead.reference)];
  }
  await db.saveConversation(saved, { wa_number: wa, id, state: result.state, data: result.data });

  // After a refusal or STOP, keep no transcript.
  if (result.refused) await db.deleteMessages(id);
  else await db.addMessage(id, 'IN', reply?.title ?? input.text ?? `[${message.type}]`);

  for (const out of result.out) {
    if ((await send(wa, out)) && !result.refused) await db.addMessage(id, 'OUT', out.body).catch(() => {});
  }
}

const company = () => process.env.TEST_COMPANY || 'Société Test';

export function payload(m) {
  if (m.type === 'text') return { type: 'text', text: { body: m.body } };
  const interactive = m.type === 'list'
    ? { type: 'list', body: { text: m.body },
        action: { button: 'Choisir', sections: [{ rows: m.rows.map(([id, title]) => ({ id, title })) }] } }
    : { type: 'button', body: { text: m.body },
        action: { buttons: m.list.map(([id, title]) => ({ type: 'reply', reply: { id, title } })) } };
  if (m.footer) interactive.footer = { text: m.footer };
  return { type: 'interactive', interactive };
}

async function send(to, message) {
  const res = await fetch(`${GRAPH}/${process.env.PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, ...payload(message) }),
  });
  // Log Meta's error code only, never the phone number or the message.
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    console.error('WhatsApp send failed', res.status, err.error?.code);
  }
  return res.ok;
}
