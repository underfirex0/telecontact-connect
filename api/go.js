// The WhatsApp button on a Telecontact listing points here: /w/<company code>
// It creates a short-lived reference, then opens WhatsApp with the pre-filled message.
import crypto from 'node:crypto';
import { one, insert } from '../lib/db.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const HOURS = 48;
const redirect = (to) => new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store' } });

export async function GET(request) {
  const q = new URL(request.url).searchParams;
  const url = new URL(request.url);
  const code = q.get('c') ?? /^\/w\/([^/]+)$/.exec(url.pathname)?.[1] ?? '';
  try {
    const company = /^[a-z0-9]{6,20}$/i.test(code) && (await one(`companies?code=eq.${code}&active=is.true`));
    // Unknown company, or a robot previewing the link: no reference is created.
    if (!company || /bot|crawl|spider|preview|facebookexternalhit/i.test(request.headers.get('user-agent') ?? '')) {
      return redirect('https://www.telecontact.ma');
    }
    const ref = Array.from({ length: 9 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
    await insert('clicks', {
      ref, company_id: company.id, source: (q.get('s') ?? '').slice(0, 40),
      expires_at: new Date(Date.now() + HOURS * 3600e3).toISOString(),
    });
    const number = (process.env.WA_NUMBER || '212664385694').replace(/\D/g, '');
    const text = `Bonjour, je souhaite contacter ${company.name} via Telecontact. Référence : ${ref}.`;
    return redirect(`https://wa.me/${number}?text=${encodeURIComponent(text)}`);
  } catch (error) {
    console.error('Listing button failed:', error.message);
    return redirect('https://www.telecontact.ma');
  }
}
