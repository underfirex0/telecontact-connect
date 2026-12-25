// "À faire" and the full list of requests.
import { el, get, state, head, empty, statusPill, select, ago, date, INTENT } from '../ui.js';

const filters = { tab: 'open', q: '', intent: '', who: '' };

function row(l) {
  const limit = state.boot.settings.responseHours * 3600e3;
  const late = l.status === 'NEW' && Date.now() - Date.parse(l.created_at) > limit;
  return el('a', { class: 'item', href: `#/demande/${l.id}` },
    el('div', {}, el('b', {}, l.customer_name), el('div', { class: 'muted small' }, `${l.reference} · ${ago(l.created_at)}`)),
    el('div', {}, el('div', { class: 'clip' }, el('b', {}, l.company_name), ` — ${l.need}`),
      el('div', { class: 'muted small clip' }, [INTENT[l.intent], l.subscriber ? 'abonnée' : 'non abonnée',
        l.assigned_to && `suivie par ${l.assigned_to.split('@')[0]}`,
        l.bucket === 'later' && l.next_action_at && `à revoir le ${date(l.next_action_at)}`].filter(Boolean).join(' · '))),
    el('div', { class: 'end' },
      l.stopped_at && l.status !== 'CLOSED' && el('span', { class: 'pill red' }, 'STOP'),
      l.client_msg_at && el('span', { class: 'pill blue' }, 'Nouveau message'),
      late && el('span', { class: 'pill red' }, 'En retard'),
      statusPill(l.status)));
}

const urgency = (l) => (l.stopped_at ? 0 : l.client_msg_at ? 1 : l.when === 'Dès que possible' ? 2 : l.status === 'NEW' ? 3 : 4);
const group = (title, list) => list.length > 0 && [
  el('div', { class: 'group' }, el('h2', {}, title), el('span', { class: 'muted small' }, list.length)),
  el('div', { class: 'list' }, list.map(row))];

export async function todo() {
  const { leads: all } = await get('leads');
  const mine = all.filter((l) => !l.assigned_to || l.assigned_to === state.boot.user || l.client_msg_at || l.stopped_at);
  const now = mine.filter((l) => l.bucket === 'now').sort((a, b) => urgency(a) - urgency(b) || a.created_at.localeCompare(b.created_at));
  const byDate = (a, b) => String(a.next_action_at).localeCompare(String(b.next_action_at));
  const later = mine.filter((l) => l.bucket === 'later').sort(byDate);
  const waiting = mine.filter((l) => l.bucket === 'waiting');
  const sub = now.length ? `${now.length} demande(s) attendent une action, la plus urgente en premier.` : null;
  return [
    head('À faire', sub, now.length > 0 && el('a', { class: 'btn primary', href: `#/demande/${now[0].id}` }, 'Traiter la première')),
    now.length ? el('div', { class: 'list' }, now.map(row))
      : empty('Rien à faire pour le moment', all.length ? 'Les nouvelles demandes apparaîtront ici automatiquement.'
        : 'Ajoutez une entreprise et placez son bouton WhatsApp sur sa fiche pour recevoir des demandes.',
      !all.length && el('a', { class: 'btn primary', href: '#/entreprises' }, 'Ajouter une entreprise')),
    group('Prévu plus tard', later),
    group('En attente du client', waiting),
  ];
}

const TABS = {
  open: ['En cours', (l) => !['CLOSED', 'INVALID'].includes(l.status)],
  new: ['Nouvelles', (l) => l.status === 'NEW'],
  routed: ['Transmises', (l) => ['ROUTED_SELECTED', 'ROUTED_ALTERNATIVE', 'PROSPECT_CONTACTED'].includes(l.status)],
  stuck: ['Bloquées', (l) => ['COMPANY_DECLINED', 'UNREACHABLE', 'WAITING_PERMISSION'].includes(l.status)],
  done: ['Terminées', (l) => ['CLOSED', 'INVALID'].includes(l.status)],
  all: ['Toutes', () => true],
};

export async function leads() {
  const { leads: all } = await get('leads');
  const box = el('div');
  const tabs = el('div', { class: 'tabs' });
  const norm = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const draw = () => {
    const q = norm(filters.q);
    const base = all.filter((l) => (!filters.intent || l.intent === filters.intent) &&
      (filters.who !== 'me' || l.assigned_to === state.boot.user) && (filters.who !== 'none' || !l.assigned_to) &&
      (!q || norm(`${l.reference} ${l.customer_name} ${l.company_name} ${l.need} ${l.city}`).includes(q)));
    tabs.replaceChildren(...Object.entries(TABS).map(([key, [label, test]]) => el('button', {
      type: 'button', 'aria-pressed': String(filters.tab === key), onclick: () => { filters.tab = key; draw(); },
    }, `${label} (${base.filter(test).length})`)));
    const rows = base.filter(TABS[filters.tab][1]);
    box.replaceChildren(rows.length ? el('div', { class: 'list' }, rows.map(row))
      : empty('Aucune demande ici', filters.q || filters.intent || filters.who ? 'Changez la recherche ou les filtres.' : 'Cette liste est vide.'));
  };
  const bind = (node, key, type) => { node.addEventListener(type, () => { filters[key] = node.value; draw(); }); return node; };
  draw();
  return [
    head('Demandes', 'Toutes les demandes reçues par WhatsApp.'),
    tabs,
    el('div', { class: 'filters' },
      bind(el('input', { type: 'search', placeholder: 'Nom, référence, entreprise, besoin, ville', value: filters.q, 'aria-label': 'Rechercher' }), 'q', 'input'),
      bind(select(INTENT, filters.intent, { 'aria-label': 'Type de demande' }, 'Tous les types'), 'intent', 'change'),
      bind(select({ me: 'Mes demandes', none: 'Non prises en charge' }, filters.who, { 'aria-label': 'Suivi par' }, 'Toute l’équipe'), 'who', 'change')),
    box,
  ];
}
