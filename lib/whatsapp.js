// Sending through the WhatsApp Cloud API.
const GRAPH = 'https://graph.facebook.com/v25.0';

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

// Returns Meta's message id, or null when Meta refused the message.
export async function send(to, message) {
  const res = await fetch(`${GRAPH}/${process.env.PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, ...payload(message) }),
  });
  const data = await res.json().catch(() => ({}));
  // Log Meta's error code only, never the phone number or the message.
  if (!res.ok) {
    console.error('WhatsApp send failed', res.status, data.error?.code);
    return null;
  }
  return data.messages?.[0]?.id ?? 'sent';
}
