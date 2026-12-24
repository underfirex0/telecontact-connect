// Telecontact Connect - WhatsApp webhook, first test version.
// No database yet: nothing is stored, and Meta retries are not deduplicated.
import crypto from 'node:crypto';

const GRAPH = 'https://graph.facebook.com/v25.0';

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
        if (isAllowed(message.from)) await handle(message);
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
  const reply = message.interactive?.button_reply?.id ?? message.interactive?.list_reply?.id;
  if (reply === 'continue') return send(message.from, intentList());
  if (reply?.startsWith('intent_')) {
    return send(message.from, null, 'Test réussi : votre choix a bien été reçu.');
  }
  return send(message.from, welcome(process.env.TEST_COMPANY || 'Société Test'));
}

function welcome(company) {
  return {
    type: 'button',
    body: {
      text: `Bonjour et bienvenue sur Telecontact.ma !

Vous souhaitez contacter *${company}*.

Nous allons recueillir votre demande et faciliter votre mise en relation avec cette entreprise.

*Souhaitez-vous poursuivre ?*

Vous échangez avec l'assistant Telecontact, un service opéré par EDICOM, et non directement avec l'entreprise.`,
    },
    footer: { text: 'https://www.telecontact.ma/service_whatsapp' },
    action: { buttons: [{ type: 'reply', reply: { id: 'continue', title: 'OUI, CONTINUER' } }] },
  };
}

function intentList() {
  return {
    type: 'list',
    body: { text: "*Quel est votre besoin aujourd'hui ?*\n\nChoisissez une option :" },
    action: {
      button: 'Choisir',
      sections: [{
        rows: [
          { id: 'intent_price', title: 'Demander un prix / devis' },
          { id: 'intent_info', title: 'Demander une information' },
          { id: 'intent_callback', title: 'Être rappelé' },
        ],
      }],
    },
  };
}

async function send(to, interactive, text) {
  const content = interactive
    ? { type: 'interactive', interactive }
    : { type: 'text', text: { body: text } };
  const res = await fetch(`${GRAPH}/${process.env.PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, ...content }),
  });
  // Log Meta's error code only, never the phone number or the message.
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    console.error('WhatsApp send failed', res.status, err.error?.code);
  }
}
