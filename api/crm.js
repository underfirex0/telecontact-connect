// CRM API. Every request except login needs a signed-in team member.
import { rest, all, one, insert, update, remove, db } from '../lib/db.js';
import { login, currentUser, loggedOut } from '../lib/auth.js';
import { send } from '../lib/whatsapp.js';
import { TO_CHECK, addToDirectory } from '../lib/directory.js';
import * as wf from '../lib/workflow.js';

const DAY = 24 * 3600e3;
const q = encodeURIComponent;
const num = (v) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);

class Refused extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

function reply(status, data, cookies = []) {
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify(data), { status, headers });
}

const event = (lead_id, author, kind, body = '') =>
  rest('lead_events', { method: 'POST', body: { lead_id, author, kind, body } });

const settings = async () => ({
  maxAlternatives: 3, responseHours: 2,
  ...((await one('settings?key=eq.app'))?.value ?? {}),
});

const getLead = async (id) => {
  const lead = num(id) && (await one(`leads?id=eq.${num(id)}`));
  if (!lead) throw new Refused('Demande introuvable.', 404);
  return lead;
};

// Everything needed to decide what the agent may do next.
async function contextOf(lead, user) {
  const [company, events, disclosures, config] = await Promise.all([
    lead.company_id ? one(`companies?id=eq.${lead.company_id}`) : null,
    all(`lead_events?lead_id=eq.${lead.id}&order=id.desc`),
    all(`disclosures?lead_id=eq.${lead.id}&order=id.asc`),
    settings(),
  ]);
  return {
    company, events, disclosures, user: user.email,
    attempts: events.filter((e) => e.kind === 'NO_ANSWER').length,
    alternatives: disclosures.filter((d) => d.alternative).length,
    maxAlternatives: config.maxAlternatives,
  };
}

const LIST = 'id,reference,status,company_id,company_name,intent,need,customer_name,assigned_to,next_action_at,client_msg_at,stopped_at,outcome,created_at,updated_at,city:details->>city,when:details->>when';

const views = {
  async boot(user) {
    const [leads, config] = await Promise.all([all('leads?select=status,next_action_at,client_msg_at,stopped_at'), settings()]);
    return {
      user: user.email, admin: user.admin, settings: config,
      labels: { status: wf.STATUS, outcome: wf.OUTCOMES, channel: wf.CHANNELS },
      todo: leads.filter((l) => wf.bucket(l) === 'now').length,
    };
  },

  async leads() {
    const [leads, companies] = await Promise.all([
      all(`leads?select=${LIST}&order=created_at.desc`),
      all('companies?select=id,subscription'),
    ]);
    const subscribers = new Set(companies.filter(wf.isSubscriber).map((c) => c.id));
    return { leads: leads.map((l) => ({ ...l, bucket: wf.bucket(l), subscriber: subscribers.has(l.company_id) })) };
  },

  async lead(user, params) {
    let lead = await getLead(params.get('id'));
    await event(lead.id, user.email, 'VIEW'); // who opened which personal data
    const context = await contextOf(lead, user);
    const [consents, messages, conversation, others] = await Promise.all([
      all(`consent_events?conversation_id=eq.${lead.conversation_id}&order=created_at.asc`),
      all(`messages?conversation_id=eq.${lead.conversation_id}&order=id.asc`),
      one(`conversations?wa_number=eq.${q(lead.wa_number)}`),
      lead.wa_number ? all(`leads?wa_number=eq.${q(lead.wa_number)}&id=neq.${lead.id}&select=id,reference,company_name,status&order=id.desc`) : [],
    ]);
    if (lead.client_msg_at) {
      lead = (await update(`leads?id=eq.${lead.id}`, { client_msg_at: null }))[0];
    }
    const lastIn = messages.filter((m) => m.direction === 'IN').at(-1);
    return {
      lead, company: context.company, consents, messages, others,
      disclosures: context.disclosures,
      events: context.events.filter((e) => e.kind !== 'VIEW'),
      guide: wf.guide(lead, context),
      script: wf.callScript(lead, context.company),
      companyMessage: lead.erased_at || lead.stopped_at ? '' : wf.companyMessage(lead),
      chat: {
        // WhatsApp only allows free replies for 24 hours after the client's last message.
        open: Boolean(!lead.erased_at && lastIn && Date.now() - Date.parse(lastIn.created_at) < DAY),
        human: conversation?.id === lead.conversation_id && Boolean(conversation.data.human),
      },
    };
  },

  // Professionals who could answer, when the first one cannot and the client agreed.
  async matches(user, params) {
    const lead = await getLead(params.get('id'));
    const companies = await all('companies?active=is.true&order=name.asc');
    const origin = companies.find((c) => c.id === lead.company_id);
    const done = new Set((await all(`disclosures?lead_id=eq.${lead.id}&select=company_id`)).map((d) => d.company_id));
    const norm = (s) => str(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const need = norm(lead.need);
    const city = norm(lead.details?.city || origin?.city);
    const scored = companies.filter((c) => c.id !== lead.company_id && !done.has(c.id)).map((c) => {
      const why = [];
      let score = 0;
      const activity = norm(c.activity);
      if (origin?.activity && activity === norm(origin.activity)) { score += 4; why.push('même activité'); }
      else if (activity && activity.split(/[^a-z0-9]+/).some((w) => w.length > 3 && need.includes(w))) { score += 3; why.push('activité liée au besoin'); }
      if (city && norm(c.city) === city) { score += 2; why.push(c.city); }
      if (score && wf.isSubscriber(c)) { score += 1; why.push('abonné'); }
      return { id: c.id, name: c.name, city: c.city, activity: c.activity, score, why: why.join(', ') };
    });
    return { matches: scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)) };
  },

  async companies() {
    const [companies, leads, clicks] = await Promise.all([
      all('companies?order=name.asc'),
      all('leads?select=company_id'),
      all('clicks?select=company_id'),
    ]);
    const count = (rows, id) => rows.filter((r) => r.company_id === id).length;
    return { companies: companies.map((c) => ({ ...c, leads: count(leads, c.id), clicks: count(clicks, c.id) })) };
  },

  async company(user, params) {
    const id = num(params.get('id'));
    const company = id && (await one(`companies?id=eq.${id}`));
    if (!company) throw new Refused('Entreprise introuvable.', 404);
    const [leads, clicks, received] = await Promise.all([
      all(`leads?company_id=eq.${id}&select=${LIST}&order=created_at.desc`),
      all(`clicks?company_id=eq.${id}&select=used_at`),
      all(`disclosures?company_id=eq.${id}&select=alternative`),
    ]);
    return { company, leads, clicks: clicks.length, started: clicks.filter((c) => c.used_at).length, received: received.length };
  },

  async stats(user, params) {
    const days = [7, 30, 90].includes(Number(params.get('days'))) ? Number(params.get('days')) : 30;
    const since = q(new Date(Date.now() - days * DAY).toISOString());
    const [clicks, sessions, leads, disclosures, events] = await Promise.all([
      all(`clicks?created_at=gte.${since}&select=used_at,company_id`),
      all(`sessions?created_at=gte.${since}&select=intent,asked_consent,consent,completed`),
      all(`leads?created_at=gte.${since}&select=id,status,intent,company_id,company_name,outcome,created_at,city:details->>city`),
      all(`disclosures?created_at=gte.${since}&select=lead_id,alternative`),
      all(`lead_events?created_at=gte.${since}&kind=in.(CALL,NO_ANSWER)&select=lead_id,created_at`),
    ]);
    const companies = await all('companies?select=id,subscription,activity');
    const byId = new Map(companies.map((c) => [c.id, c]));
    const tally = (rows, key) => Object.entries(rows.reduce((m, r) => {
      const k = key(r);
      if (k) m[k] = (m[k] ?? 0) + 1;
      return m;
    }, {})).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const waits = leads.map((l) => {
      const first = events.filter((e) => e.lead_id === l.id).map((e) => Date.parse(e.created_at)).sort((a, b) => a - b)[0];
      return first ? (first - Date.parse(l.created_at)) / 60000 : null;
    }).filter((v) => v !== null).sort((a, b) => a - b);
    const called = new Set(events.map((e) => e.lead_id));
    return {
      days,
      funnel: [
        ['Clics sur le bouton', clicks.length],
        ['Conversations démarrées', sessions.length],
        ['Autorisation demandée', sessions.filter((s) => s.asked_consent).length],
        ['Autorisation accordée', sessions.filter((s) => s.consent).length],
        ['Demandes enregistrées', leads.length],
        ['Transmises à un professionnel', new Set(disclosures.map((d) => d.lead_id)).size],
        ['Client contacté', leads.filter((l) => l.status === 'PROSPECT_CONTACTED' || ['WON', 'SERVED'].includes(l.outcome)).length],
      ],
      refusals: sessions.filter((s) => s.consent === false).length,
      medianMinutes: waits.length ? Math.round(waits[Math.floor(waits.length / 2)]) : null,
      nonSubscribersCalled: new Set(leads.filter((l) => called.has(l.id) && l.company_id && !wf.isSubscriber(byId.get(l.company_id))).map((l) => l.company_id)).size,
      alternatives: disclosures.filter((d) => d.alternative).length,
      intents: ['PRICE', 'INFO', 'CALLBACK'].map((i) => [i, sessions.filter((s) => s.intent === i).length, sessions.filter((s) => s.intent === i && s.completed).length]),
      companies: tally(leads, (l) => l.company_name),
      cities: tally(leads, (l) => l.city && l.city.trim().toLowerCase().replace(/^./, (c) => c.toUpperCase())),
      activities: tally(leads, (l) => byId.get(l.company_id)?.activity),
      outcomes: tally(leads.filter((l) => l.outcome), (l) => wf.OUTCOMES[l.outcome]),
    };
  },

  async access(user) {
    if (!user.admin) throw new Refused('Réservé aux administrateurs.', 403);
    const rows = (await rest('lead_events?kind=in.(VIEW,ERASE,IMPORT)&order=id.desc&limit=100')).rows;
    const ids = [...new Set(rows.map((r) => r.lead_id))];
    const leads = ids.length ? await all(`leads?id=in.(${ids.join(',')})&select=id,reference`) : [];
    const ref = new Map(leads.map((l) => [l.id, l.reference]));
    return { rows: rows.map((r) => ({ ...r, reference: ref.get(r.lead_id) })) };
  },
};

const companyRow = (input) => {
  const row = {
    name: str(input.name, 80), activity: str(input.activity, 80), city: str(input.city, 60),
    phone: str(input.phone, 30), whatsapp: str(input.whatsapp, 30), contact_person: str(input.contact_person, 80),
    email: str(input.email, 120), notes: str(input.notes, 1000),
    subscription: ['NONE', 'TRIAL', 'ACTIVE', 'PAUSED'].includes(input.subscription) ? input.subscription : 'NONE',
    active: input.active !== false, updated_at: new Date().toISOString(),
  };
  // These characters would change how WhatsApp displays the company name.
  row.name = row.name.replace(/[*_~`\n]/g, '').trim();
  if (row.name.length < 2) throw new Refused('Indiquez le nom de l’entreprise.');
  return row;
};

const actions = {
  async act(user, body) {
    const lead = await getLead(body.id);
    const context = await contextOf(lead, user);
    const target = num(body.company) ? await one(`companies?id=eq.${num(body.company)}&active=is.true`) : null;
    let result;
    try { result = wf.apply(String(body.do), lead, body, { ...context, target }); } catch (e) { throw new Refused(e.message, 409); }
    // Change the request only if nobody else did in the meantime.
    const saved = await update(`leads?id=eq.${lead.id}&updated_at=eq.${q(lead.updated_at)}`, result.patch);
    if (!saved.length) throw new Refused('La demande vient d’être modifiée par quelqu’un d’autre. Actualisez.', 409);
    if (result.disclosure) await insert('disclosures', { lead_id: lead.id, ...result.disclosure });
    if (result.consent) {
      await db.addConsent({ conversation_id: lead.conversation_id, wa_number: lead.wa_number, company_name: lead.company_name,
        data_shared: 'nom, numéro de contact, description du besoin', ...result.consent });
    }
    for (const e of result.events) await event(lead.id, e.author, e.kind, e.body);
    return {};
  },

  // A team member writes to the client. The assistant then stays silent.
  async message(user, body) {
    const lead = await getLead(body.id);
    const text = str(body.text, 1000);
    if (!text || lead.erased_at) throw new Refused('Message vide.');
    const lastIn = (await rest(`messages?conversation_id=eq.${lead.conversation_id}&direction=eq.IN&order=id.desc&limit=1`)).rows[0];
    if (!lastIn || Date.now() - Date.parse(lastIn.created_at) > DAY) {
      throw new Refused('Plus de 24 h depuis le dernier message du client : WhatsApp n’autorise plus la réponse libre.', 409);
    }
    await takeover(lead, true);
    const waId = await send(lead.wa_number, { type: 'text', body: text });
    if (!waId) throw new Refused('WhatsApp a refusé le message.', 502);
    await db.addMessage(lead.conversation_id, 'OUT', text, { wa_id: waId, author: user.email });
    return {};
  },

  async takeover(user, body) {
    const lead = await getLead(body.id);
    await takeover(lead, body.human === true);
    await event(lead.id, user.email, 'NOTE', body.human === true ? 'A pris la main sur la conversation' : 'A rendu la conversation à l’assistant');
    return {};
  },

  // The client typed a company name that did not match the directory: the team links it.
  async link_company(user, body) {
    const lead = await getLead(body.id);
    const company = num(body.company) && (await one(`companies?id=eq.${num(body.company)}`));
    if (!company) throw new Refused('Choisissez une entreprise.');
    // A company added automatically may turn out to be a misspelling of an existing one.
    const current = lead.company_id && (await one(`companies?id=eq.${lead.company_id}`));
    if (lead.erased_at || (current && (!current.notes.startsWith(TO_CHECK) || current.id === company.id))) {
      throw new Refused('Cette demande est déjà associée. Actualisez.', 409);
    }
    await update(`leads?id=eq.${lead.id}`, { company_id: company.id, updated_at: new Date().toISOString() });
    await event(lead.id, user.email, 'NOTE', `Associée à ${company.name} dans l’annuaire`);
    // Remove the automatic entry if nothing else uses it.
    if (current) {
      const used = await Promise.all(['leads', 'disclosures', 'clicks'].map((t) => one(`${t}?company_id=eq.${current.id}&select=company_id`)));
      if (!used.some(Boolean)) await remove(`companies?id=eq.${current.id}`);
    }
    return {};
  },

  // For requests saved before their company was in the directory.
  async add_company(user, body) {
    const lead = await getLead(body.id);
    if (lead.company_id || lead.erased_at) throw new Refused('Cette demande est déjà associée. Actualisez.', 409);
    const id = await addToDirectory(lead.company_name);
    if (!id) throw new Refused('Une entreprise porte déjà ce nom : utilisez « Associer ».', 409);
    await update(`leads?id=eq.${lead.id}`, { company_id: id, updated_at: new Date().toISOString() });
    await event(lead.id, user.email, 'NOTE', 'Entreprise ajoutée à l’annuaire');
    return {};
  },

  async save_company(user, body) {
    const row = companyRow(body.company ?? {});
    row.notes = row.notes.replace(TO_CHECK, '').trim();
    const id = num(body.id);
    const saved = id ? (await update(`companies?id=eq.${id}`, row))[0] : await insert('companies', row);
    if (!saved) throw new Refused('Entreprise introuvable.', 404);
    return { id: saved.id };
  },

  async import_companies(user, body) {
    if (!user.admin) throw new Refused('Réservé aux administrateurs.', 403);
    const rows = (Array.isArray(body.rows) ? body.rows : []).slice(0, 500).map(companyRow);
    const key = (c) => `${c.name}|${c.city}`.toLowerCase();
    const known = new Set((await all('companies?select=name,city')).map(key));
    const fresh = rows.filter((r) => !known.has(key(r)) && known.add(key(r)));
    if (fresh.length) await rest('companies', { method: 'POST', body: fresh });
    return { added: fresh.length, skipped: rows.length - fresh.length };
  },

  async save_settings(user, body) {
    if (!user.admin) throw new Refused('Réservé aux administrateurs.', 403);
    const clamp = (v, min, max, d) => (Number.isInteger(Number(v)) ? Math.min(max, Math.max(min, Number(v))) : d);
    const value = { maxAlternatives: clamp(body.maxAlternatives, 1, 10, 3), responseHours: clamp(body.responseHours, 1, 72, 2) };
    await rest('settings', { method: 'POST', body: { key: 'app', value }, prefer: 'resolution=merge-duplicates' });
    return {};
  },

  // Deletion request: remove the person, keep the fact that a request existed.
  async erase(user, body) {
    if (!user.admin) throw new Refused('Réservé aux administrateurs.', 403);
    const lead = await getLead(body.id);
    if (str(body.confirm) !== lead.reference) throw new Refused('Recopiez la référence pour confirmer.');
    await db.deleteMessages(lead.conversation_id);
    await remove(`conversations?id=eq.${lead.conversation_id}`);
    await update(`consent_events?conversation_id=eq.${lead.conversation_id}`, { wa_number: '', text_shown: '[effacé]' });
    await remove(`lead_events?lead_id=eq.${lead.id}&kind=neq.VIEW`);
    await update(`leads?id=eq.${lead.id}`, {
      customer_name: 'Données effacées', contact_phone: '', wa_number: '', need: '[effacé]', details: {},
      status: OPEN_OR(lead.status), erased_at: new Date().toISOString(), client_msg_at: null, updated_at: new Date().toISOString(),
    });
    await event(lead.id, user.email, 'ERASE', 'Données personnelles effacées');
    return {};
  },
};

const OPEN_OR = (status) => (wf.OPEN(status) ? 'CLOSED' : status);

async function takeover(lead, human) {
  const conv = await one(`conversations?wa_number=eq.${q(lead.wa_number)}`);
  if (!conv || conv.id !== lead.conversation_id) {
    throw new Refused('Le client a commencé une nouvelle conversation. Ouvrez sa demande la plus récente.', 409);
  }
  await db.saveConversation(conv, { ...conv, data: { ...conv.data, human } });
}

async function guard(run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Refused) return reply(error.status, { error: error.message });
    console.error('CRM failed:', error.message);
    return reply(500, { error: 'Erreur serveur. Réessayez.' });
  }
}

export const GET = (request) => guard(async () => {
  const user = await currentUser(request);
  if (!user) return reply(401, { error: 'login' });
  const params = new URL(request.url).searchParams;
  const view = params.get('view') ?? 'boot';
  if (!Object.hasOwn(views, view)) return reply(404, { error: 'introuvable' }, user.cookies);
  return reply(200, await views[view](user, params), user.cookies);
});

export const POST = (request) => guard(async () => {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return reply(415, { error: 'format' });
  const body = await request.json().catch(() => ({}));
  if (body.action === 'login') {
    const s = await login(String(body.email ?? ''), String(body.password ?? ''));
    return s ? reply(200, { user: s.email }, s.cookies) : reply(401, { error: 'Email ou mot de passe refusé.' });
  }
  if (body.action === 'logout') return reply(200, {}, loggedOut());
  const user = await currentUser(request);
  if (!user) return reply(401, { error: 'login' });
  if (!Object.hasOwn(actions, body.action)) return reply(400, { error: 'Demande invalide' }, user.cookies);
  return reply(200, await actions[body.action](user, body), user.cookies);
});
