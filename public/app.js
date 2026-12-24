// CRM screens. All text is inserted as text, never as HTML.
const app = document.getElementById('app');
const STATUS = { NEW: 'Nouvelle', ASSIGNED: 'Prise en charge', CALL_ATTEMPTED: 'Appel tenté', COMPANY_REACHED: 'Entreprise jointe',
  COMPANY_ACCEPTED: 'Entreprise d’accord', COMPANY_DECLINED: 'Entreprise refuse', WAITING_PERMISSION: 'Attente autorisation client',
  ROUTED_SELECTED: 'Transmise à l’entreprise', ROUTED_ALTERNATIVE: 'Transmise à un autre pro', PROSPECT_CONTACTED: 'Client contacté',
  CLOSED: 'Clôturée', UNREACHABLE: 'Injoignable', INVALID: 'Invalide / doublon' };
const INTENT = { PRICE: 'Prix / devis', INFO: 'Information', CALLBACK: 'Rappel' };
const KIND = { NOTE: 'Note', CALL: 'Appel à l’entreprise', DISCLOSURE: 'Transmission des données', STATUS: 'Statut' };
const filters = { q: '', status: '', intent: '' };

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter((c) => c !== null && c !== false && c !== undefined));
  return node;
}
const date = (s) => new Date(s).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const options = (map, value, all) => [all && el('option', { value: '', textContent: all }),
  ...Object.entries(map).map(([v, t]) => el('option', { value: v, textContent: t, selected: v === value }))];

async function api(query = '', body) {
  const res = await fetch('/api/crm' + query, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && body?.action !== 'login') { showLogin(); return null; }
  if (!res.ok) throw new Error(data.error || 'Erreur');
  return data;
}

function showLogin() {
  const email = el('input', { type: 'email', placeholder: 'Email', autocomplete: 'username', required: true });
  const password = el('input', { type: 'password', placeholder: 'Mot de passe', autocomplete: 'current-password', required: true });
  const error = el('div', { className: 'error' });
  app.replaceChildren(el('form', { className: 'card login', onsubmit: async (e) => {
    e.preventDefault();
    try { if (await api('', { action: 'login', email: email.value, password: password.value })) route(); }
    catch (err) { error.textContent = err.message; }
  } }, el('h3', { textContent: 'Telecontact Connect — CRM' }), email, password,
  el('button', { className: 'primary', textContent: 'Se connecter' }), error));
}

function frame(...content) {
  app.replaceChildren(
    el('header', {}, el('b', { textContent: 'Telecontact Connect' }),
      el('button', { textContent: 'Actualiser', onclick: route }),
      el('button', { textContent: 'Déconnexion', onclick: async () => { await api('', { action: 'logout' }); showLogin(); } })),
    el('main', {}, ...content));
}

async function showList() {
  const data = await api();
  if (!data) return;
  const body = el('tbody');
  const count = el('div', { className: 'muted' });
  const draw = () => {
    const q = filters.q.toLowerCase();
    const rows = data.leads.filter((l) => (!filters.status || l.status === filters.status) && (!filters.intent || l.intent === filters.intent) &&
      (!q || `${l.reference} ${l.customer_name} ${l.company_name} ${l.need}`.toLowerCase().includes(q)));
    count.textContent = `${rows.length} demande(s)`;
    body.replaceChildren(...rows.map((l) => el('tr', { className: 'row', onclick: () => { location.hash = l.id; } },
      el('td', {}, el('b', { textContent: l.reference }), el('div', { className: 'muted', textContent: date(l.created_at) })),
      el('td', { textContent: l.customer_name }), el('td', { textContent: l.company_name }),
      el('td', {}, el('div', { textContent: l.need }), el('div', { className: 'muted', textContent: INTENT[l.intent] })),
      el('td', {}, el('span', { className: 'tag', textContent: STATUS[l.status] || l.status })))));
  };
  const bind = (node, key, event) => { node.addEventListener(event, () => { filters[key] = node.value; draw(); }); return node; };
  frame(el('div', { className: 'bar' },
    bind(el('input', { placeholder: 'Référence, client, entreprise, besoin…', value: filters.q }), 'q', 'input'),
    bind(el('select', {}, ...options(STATUS, filters.status, 'Tous les statuts')), 'status', 'change'),
    bind(el('select', {}, ...options(INTENT, filters.intent, 'Tous les types')), 'intent', 'change')),
  el('div', { className: 'card scroll' }, el('table', {}, el('thead', {}, el('tr', {},
    ...['Référence', 'Client', 'Entreprise', 'Besoin', 'Statut'].map((t) => el('th', { textContent: t })))), body), count));
  draw();
}

async function showLead(id) {
  const data = await api(`?id=${id}`);
  if (!data) return;
  const { lead, consents, messages, events } = data;
  const error = el('div', { className: 'error' });
  const send = async (body) => {
    try { if (await api('', { id: lead.id, ...body })) showLead(id); }
    catch (err) { error.textContent = err.message; }
  };
  const info = (pairs) => el('dl', {}, ...pairs.flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));
  const card = (title, ...content) => el('div', { className: 'card' }, el('h3', { textContent: title }), ...content);
  const status = el('select', { onchange: () => send({ action: 'status', status: status.value }) }, ...options(STATUS, lead.status));
  const kind = el('select', {}, ...options({ NOTE: KIND.NOTE, CALL: KIND.CALL, DISCLOSURE: KIND.DISCLOSURE }, 'NOTE'));
  const note = el('textarea', { placeholder: 'Résultat de l’appel, personne jointe, à qui et par quel canal les données ont été transmises…' });

  frame(el('div', { className: 'bar' }, el('button', { textContent: '← Retour', onclick: () => { location.hash = ''; } })),
    el('div', { className: 'grid' },
      el('div', {},
        card(lead.reference, info([['Entreprise', lead.company_name], ['Type', INTENT[lead.intent]], ['Besoin', lead.need],
          ['Client', lead.customer_name], ['Téléphone', '+' + lead.contact_phone], ['WhatsApp', '+' + lead.wa_number], ['Reçue', date(lead.created_at)]])),
        card('Autorisations du client', ...consents.map((c) => el('p', {},
          el('span', { className: 'tag ' + (c.granted ? 'yes' : 'no'), textContent: c.granted ? 'OUI' : 'NON' }),
          ` ${c.kind === 'SELECTED_COMPANY' ? `Transmettre à ${c.company_name}` : 'Proposer d’autres professionnels'} `,
          el('span', { className: 'muted', textContent: `${date(c.created_at)} · texte ${c.text_version}` })))),
        card('Conversation', ...messages.map((m) => el('div', { className: 'msg ' + m.direction, textContent: m.body })))),
      el('div', {},
        card('Suivi', status, error, el('div', {}, note), el('div', { className: 'bar' }, kind,
          el('button', { className: 'primary', textContent: 'Ajouter', onclick: () => note.value.trim() && send({ action: 'event', kind: kind.value, text: note.value }) }))),
        card('Historique', ...(events.length ? events.map((e) => el('p', {},
          el('b', { textContent: KIND[e.kind] || e.kind }), ` : ${e.kind === 'STATUS' ? STATUS[e.body] || e.body : e.body}`,
          el('div', { className: 'muted', textContent: `${date(e.created_at)} · ${e.author}` }))) : [el('p', { className: 'muted', textContent: 'Aucune action.' })])))));
}

async function route() {
  try {
    const id = Number(location.hash.slice(1));
    await (id ? showLead(id) : showList());
  } catch (err) {
    frame(el('div', { className: 'card error', textContent: err.message }));
  }
}
addEventListener('hashchange', route);
route();
