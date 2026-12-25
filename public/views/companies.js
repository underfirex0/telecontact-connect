// The directory of companies, and the WhatsApp button of each listing.
import { el, get, post, state, busy, head, empty, dialog, field, select, toast, copy, statusPill, subscriptionPill, SUBSCRIPTION, INTENT, ago } from '../ui.js';

const filters = { q: '', sub: '' };

function editor(company, onSaved) {
  const input = (name, props = {}) => el('input', { name, value: company?.[name] ?? '', maxLength: 120, ...props });
  const inputs = {
    name: input('name', { required: true, minLength: 2, maxLength: 80 }), activity: input('activity', { placeholder: 'Climatisation' }), city: input('city'),
    phone: input('phone', { type: 'tel', placeholder: '05 22 00 00 00' }), whatsapp: input('whatsapp', { type: 'tel', placeholder: '+212 6 00 00 00 00' }),
    contact_person: input('contact_person'), email: input('email', { type: 'email' }),
    subscription: select(SUBSCRIPTION, company?.subscription ?? 'NONE'),
    notes: el('textarea', { maxLength: 1000, value: company?.notes ?? '' }),
  };
  const active = el('input', { type: 'checkbox', checked: company?.active ?? true });
  const labels = { name: 'Nom (comme sur Telecontact)', activity: 'Activité', city: 'Ville', phone: 'Téléphone professionnel', whatsapp: 'WhatsApp professionnel',
    contact_person: 'Personne à contacter', email: 'Email', subscription: 'Abonnement', notes: 'Notes' };
  dialog(company ? 'Modifier l’entreprise' : 'Nouvelle entreprise', [
    el('div', { class: 'grid2' }, Object.entries(inputs).map(([k, node]) => {
      const f = field(labels[k], node);
      if (k === 'name' || k === 'notes') f.classList.add('wide');
      return f;
    })),
    el('label', { class: 'check' }, active, el('span', {}, 'Bouton WhatsApp actif')),
  ], 'Enregistrer', async () => {
    const value = Object.fromEntries(Object.entries(inputs).map(([k, n]) => [k, n.value]));
    const { id } = await post('save_company', { id: company?.id, company: { ...value, active: active.checked } });
    toast('Entreprise enregistrée');
    await onSaved(id);
  });
}

function importer(reload) {
  const text = el('textarea', { required: true, rows: 8, placeholder: 'Nom;Activité;Ville;Téléphone;WhatsApp\nAtlas Clim;Climatisation;Casablanca;05 22 00 00 00;' });
  const file = el('input', { type: 'file', accept: '.csv,text/csv', onchange: async () => { text.value = await file.files[0]?.text() ?? ''; } });
  dialog('Importer des entreprises', [
    el('p', {}, 'Une entreprise par ligne, colonnes séparées par des points-virgules : nom, activité, ville, téléphone, WhatsApp. Les doublons sont ignorés.'),
    field('Fichier CSV (facultatif)', file), field('Liste', text),
  ], 'Importer', async () => {
    const lines = text.value.split(/\r?\n/).filter((l) => l.trim());
    if (/^\s*"?nom"?\s*[;\t]/i.test(lines[0] ?? '')) lines.shift();
    const rows = lines.map((l) => {
      const [name, activity, city, phone, whatsapp] = l.split(/[;\t]/).map((v) => v.replace(/^"|"$/g, '').trim());
      return { name, activity, city, phone, whatsapp };
    });
    if (rows.length > 500) throw new Error('500 lignes maximum à la fois.');
    const r = await post('import_companies', { rows });
    toast(`${r.added} ajoutée(s), ${r.skipped} déjà présente(s)`);
    await reload();
  });
}

export async function companies(_, reload) {
  const { companies: all } = await get('companies');
  const box = el('div');
  const open = (id) => { location.hash = `#/entreprise/${id}`; };
  const draw = () => {
    const q = filters.q.toLowerCase();
    const rows = all.filter((c) => (!q || `${c.name} ${c.activity} ${c.city}`.toLowerCase().includes(q)) && (!filters.sub || c.subscription === filters.sub));
    box.replaceChildren(rows.length ? el('div', { class: 'list' }, rows.map((c) => el('a', { class: 'item', href: `#/entreprise/${c.id}` },
      el('div', {}, el('b', {}, c.name), el('div', { class: 'muted small' }, [c.activity, c.city].filter(Boolean).join(', ') || 'À compléter')),
      el('div', { class: 'muted small' }, `${c.clicks} clic(s), ${c.leads} demande(s)`),
      el('div', { class: 'end' }, c.notes.startsWith('Ajoutée automatiquement') && el('span', { class: 'pill amber' }, 'À vérifier'), !c.active && el('span', { class: 'pill red' }, 'Bouton désactivé'), subscriptionPill(c.subscription)))))
      : all.length ? empty('Aucune entreprise trouvée', 'Changez la recherche ou le filtre.')
        : empty('Aucune entreprise pour l’instant', 'Ajoutez une entreprise pour créer le bouton WhatsApp de sa fiche Telecontact.',
          el('button', { class: 'primary', onclick: () => editor(null, open) }, 'Ajouter une entreprise')));
  };
  const bind = (node, key, type) => { node.addEventListener(type, () => { filters[key] = node.value; draw(); }); return node; };
  draw();
  return [
    head('Entreprises', `${all.length} dans l’annuaire`,
      state.boot.admin && el('button', { onclick: () => importer(reload) }, 'Importer'),
      el('button', { class: 'primary', onclick: () => editor(null, open) }, 'Ajouter une entreprise')),
    el('div', { class: 'filters' },
      bind(el('input', { type: 'search', placeholder: 'Nom, activité, ville', value: filters.q, 'aria-label': 'Rechercher' }), 'q', 'input'),
      bind(select(SUBSCRIPTION, filters.sub, { 'aria-label': 'Abonnement' }, 'Tous les abonnements'), 'sub', 'change')),
    box,
  ];
}

const copyLine = (value, label) => el('div', { class: 'copyline' },
  el('input', { readOnly: true, value, 'aria-label': label, onfocus: (e) => e.target.select() }), el('button', { onclick: () => copy(value) }, 'Copier'));

export async function company(id, reload) {
  const data = await get('company', { id });
  const c = data.company;
  const url = `${location.origin}/w/${c.code}`;
  const snippet = `<a href="${url}" target="_blank" rel="nofollow noopener">Contacter cette entreprise sur WhatsApp</a>`;
  const stat = (n, label) => el('div', { class: 'card stat' }, el('b', {}, n), el('span', {}, label));
  const subscribed = ['ACTIVE', 'TRIAL'].includes(c.subscription);
  return [
    el('p', {}, el('a', { href: '#/entreprises' }, 'Retour aux entreprises')),
    head(c.name, [c.activity, c.city].filter(Boolean).join(', '), subscriptionPill(c.subscription),
      el('button', { onclick: () => editor(c, reload) }, 'Modifier')),
    el('div', { class: 'stats' }, stat(data.clicks, 'clics sur le bouton'), stat(data.started, 'messages envoyés'),
      stat(data.leads.length, 'demandes enregistrées'), stat(data.received, 'fois où elle a reçu un client')),
    el('div', { class: 'cols' },
      el('div', { class: 'stack' },
        el('section', { class: 'card stack' }, el('h2', {}, 'Bouton WhatsApp de la fiche'),
          c.active ? [el('p', {}, 'Placez ce lien sur sa fiche Telecontact. Chaque clic ouvre WhatsApp avec le nom de l’entreprise et une référence.'),
            copyLine(url, 'Lien du bouton'), field('Code HTML pour le site', copyLine(snippet, 'Code HTML')),
            el('div', {}, el('a', { class: 'btn primary', href: url, target: '_blank', rel: 'noopener' }, 'Tester le bouton'))]
            : el('p', { class: 'error' }, 'Bouton désactivé : réactivez-le avec « Modifier ».')),
        el('section', {}, el('div', { class: 'group' }, el('h2', {}, 'Ses demandes')),
          data.leads.length ? el('div', { class: 'list' }, data.leads.map((l) => el('a', { class: 'item', href: `#/demande/${l.id}` },
            el('div', {}, el('b', {}, l.customer_name), el('div', { class: 'muted small' }, `${l.reference} · ${ago(l.created_at)}`)),
            el('div', { class: 'clip' }, `${INTENT[l.intent]} — ${l.need}`), el('div', { class: 'end' }, statusPill(l.status)))))
            : empty('Pas encore de demande', 'Elles apparaîtront ici dès qu’un visiteur utilise son bouton.'))),
      el('div', { class: 'stack' },
        el('section', { class: 'card' }, el('h2', {}, 'Coordonnées'), el('dl', {},
          [['Téléphone', c.phone], ['WhatsApp', c.whatsapp], ['Contact', c.contact_person], ['Email', c.email], ['Notes', c.notes]]
            .map(([k, v]) => [el('dt', {}, k), el('dd', {}, v || '—')]))),
        !subscribed && data.leads.length > 0 && el('section', { class: 'next' }, el('h2', {}, 'À proposer à cette entreprise'),
          el('p', {}, `${data.leads.length} client(s) l’ont demandée sur Telecontact. Un abonnement lui permet de recevoir directement ces demandes.`)))),
  ];
}
