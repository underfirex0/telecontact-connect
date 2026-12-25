// One request: what to do next, the client, the company, the conversation and the history.
import { el, get, post, state, busy, dialog, field, select, toast, copy, statusPill, subscriptionPill, date, ago, phone, waDigits, INTENT } from '../ui.js';

const NEEDS_DIALOG = new Set(['no_answer', 'declines', 'disclose', 'disclose_alt', 'close', 'invalid', 'remind', 'permission_yes', 'permission_no', 'contacted', 'unreachable', 'ask_permission']);
const EVENT = { STATUS: 'Statut', NOTE: 'Note', CALL: 'Appel', NO_ANSWER: 'Appel sans réponse', OUTCOME: 'Résultat', STOP: 'STOP', ERASE: 'Effacement' };
const CONSENT = { SELECTED_COMPANY: (c) => `Transmettre à ${c.company_name}`, OTHER_PROFESSIONALS: () => 'Proposer d’autres professionnels', OTHER_PROFESSIONALS_LATER: () => 'Autres professionnels (accord donné ensuite)' };
const NOTE_LABEL = { declines: 'Pourquoi ?', invalid: 'Pourquoi ? (spam, doublon, hors sujet…)', permission_yes: 'Comment et quand a-t-il accepté ?' };

function local(date_) {
  const d = new Date(date_ - new Date().getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}

function whenField(values) {
  const input = el('input', { type: 'datetime-local', required: true, 'aria-label': 'Date et heure' });
  const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.getTime(); };
  const chips = [['Dans 2 h', () => Date.now() + 2 * 3600e3], ['Demain 9 h', tomorrow], ['Dans 3 jours', () => tomorrow() + 2 * 86400e3]];
  const buttons = chips.map(([label, at]) => el('button', { type: 'button', 'aria-pressed': 'false', onclick: (e) => {
    input.value = local(at());
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
  } }, label));
  buttons[0].click();
  values.when = () => new Date(input.value).toISOString();
  return el('div', { class: 'stack' }, el('b', { class: 'small' }, 'Quand revoir cette demande ?'), el('div', { class: 'chips' }, buttons), input);
}

async function companyField(values, data) {
  const { matches } = await get('matches', { id: data.lead.id });
  const hint = el('div', { class: 'muted small' });
  const tools = el('div', { class: 'actions' });
  const options = Object.fromEntries(matches.map((m) => [String(m.id), `${m.name}${m.city ? ' – ' + m.city : ''}${m.why ? ' (' + m.why + ')' : ''}`]));
  const pick = select(options, '', { required: true, onchange: () => {
    const m = matches.find((x) => String(x.id) === pick.value);
    hint.textContent = m ? [m.activity, m.city].filter(Boolean).join(', ') : '';
    tools.replaceChildren(...(m ? [el('a', { class: 'btn', href: `#/entreprise/${m.id}`, target: '_blank' }, 'Voir ses coordonnées'),
      el('button', { type: 'button', onclick: () => copy(data.companyMessage) }, 'Copier les informations du client')] : []));
  } }, 'Choisir un professionnel');
  values.company = () => pick.value;
  return el('div', { class: 'stack' }, field('Professionnel', pick), hint, tools,
    !matches.length && el('p', { class: 'error' }, 'Aucune autre entreprise enregistrée. Ajoutez-en dans Entreprises.'));
}

async function runAction(action, data, reload, button) {
  const send = async (extra = {}) => {
    await post('act', { id: data.lead.id, do: action.id, ...extra });
    toast('Enregistré');
    await reload();
  };
  const fields = action.fields ?? [];
  if (!NEEDS_DIALOG.has(action.id)) return busy(button, () => send());
  const values = {};
  const body = [];
  for (const f of fields) {
    if (f === 'when') body.push(whenField(values));
    if (f === 'company') body.push(await companyField(values, data));
    if (f === 'channel') {
      const channel = select(state.boot.labels.channel, data.company?.whatsapp ? 'WHATSAPP' : 'PHONE', { required: true });
      values.channel = () => channel.value;
      body.push(field('Comment avez-vous transmis ?', channel));
    }
    if (f === 'outcome') {
      const preset = data.lead.stopped_at ? 'STOPPED' : data.lead.status === 'PROSPECT_CONTACTED' ? 'SERVED' : '';
      const outcome = select(state.boot.labels.outcome, preset, { required: true }, 'Choisir');
      values.outcome = () => outcome.value;
      body.push(field('Résultat', outcome));
    }
    if (f === 'note' || f === 'note?') {
      const note = el('textarea', { required: f === 'note', maxLength: 1000 });
      values.note = () => note.value;
      body.push(field(NOTE_LABEL[action.id] ?? (f === 'note' ? 'Explication' : 'Note (facultatif)'), note));
    }
    if (f === 'agreed') {
      const agreed = el('input', { type: 'checkbox', required: true });
      values.agreed = () => agreed.checked;
      body.push(el('label', { class: 'check' }, agreed, el('span', {}, 'J’ai présenté la demande à ce professionnel et il accepte d’y répondre.')));
    }
  }
  if (!body.length) body.push(el('p', {}, 'Confirmez cette action.'));
  dialog(action.label, body, 'Enregistrer', () => send(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v()]))), { danger: action.danger });
}

function route({ lead, company, disclosures }) {
  const sent = disclosures.length > 0;
  const last = disclosures.at(-1);
  const node = (title, sub) => el('div', { class: 'node' }, el('b', {}, title), el('span', {}, sub));
  const link = (done, label) => el('div', { class: 'link' + (done ? ' done' : '') }, el('i', {}, label));
  return el('div', { class: 'route' },
    node(lead.customer_name, lead.erased_at ? 'Données effacées' : lead.stopped_at ? 'A demandé d’arrêter' : 'A autorisé la transmission'),
    link(true, 'demande reçue'),
    node('EDICOM', lead.assigned_to ? lead.assigned_to.split('@')[0] : 'Personne pour l’instant'),
    link(sent, sent ? 'transmise' : 'pas encore transmise'),
    node(last?.company_name ?? lead.company_name, sent ? `Le ${date(last.created_at)}` : company?.subscription === 'ACTIVE' || company?.subscription === 'TRIAL' ? 'Abonnée' : 'N’a pas les coordonnées du client'));
}

function nextStep(data, reload) {
  const { guide, lead } = data;
  const calm = ['CLOSED', 'INVALID'].includes(lead.status) || lead.erased_at;
  return el('section', { class: 'next o1' + (calm ? ' calm' : '') },
    el('h2', {}, guide.title), guide.why && el('p', {}, guide.why),
    el('div', { class: 'actions' }, guide.actions.map((a) => el('button', {
      class: [a.primary && 'primary', a.quiet && 'quiet', a.danger && 'danger'].filter(Boolean).join(' '),
      onclick: (e) => { const b = e.currentTarget; busy(null, () => runAction(a, data, reload, b)); },
    }, a.label))));
}

function need({ lead }) {
  const d = lead.details ?? {};
  const rows = [['Type', INTENT[lead.intent]], ['Produit', d.product], ['Quantité', d.quantity], ['Ville', d.city], ['Question', d.question],
    ['Précision', d.precision || d.details], ['Motif', d.reason], ['Rappel souhaité', d.when]].filter(([, v]) => v);
  return el('section', { class: 'card o3' }, el('h2', {}, 'Ce que demande le client'),
    el('dl', {}, rows.length > 1 ? rows.map(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]) : [el('dt', {}, 'Besoin'), el('dd', {}, lead.need)],
      el('dt', {}, 'Téléphone'), el('dd', {}, el('span', { class: 'phone' }, phone(lead.contact_phone))),
      lead.wa_number && lead.wa_number !== lead.contact_phone && [el('dt', {}, 'WhatsApp'), el('dd', {}, phone(lead.wa_number))]),
    lead.contact_phone && el('div', { class: 'actions' }, el('button', { onclick: () => copy('+' + lead.contact_phone) }, 'Copier le numéro')));
}

async function linkCompany({ lead }, reload) {
  const { companies } = await get('companies');
  const options = Object.fromEntries(companies.filter((c) => c.id !== lead.company_id).map((c) => [String(c.id), [c.name, c.city].filter(Boolean).join(' – ')]));
  const pick = select(options, '', { required: true }, 'Choisir une entreprise');
  dialog('Associer à l’annuaire', [
    el('p', {}, `Le client a écrit « ${lead.company_name} ». Choisissez seulement s’il s’agit bien de la même entreprise : il a autorisé la transmission à celle-ci.`),
    field('Entreprise', pick),
    el('p', { class: 'muted small' }, 'Absente de la liste ? Ajoutez-la d’abord dans Entreprises.'),
  ], 'Associer', async () => { await post('link_company', { id: lead.id, company: pick.value }); toast('Entreprise associée'); await reload(); });
}

function companyCard(data, reload) {
  const { lead, company, script, companyMessage, guide } = data;
  // The client's details are offered for sending only when the rules allow it.
  const mayShare = guide.actions.some((a) => a.id === 'disclose') || ['ROUTED_SELECTED', 'PROSPECT_CONTACTED'].includes(lead.status);
  const target = waDigits(company?.whatsapp);
  return el('section', { class: 'card o2' }, el('h2', {}, 'Entreprise demandée'),
    el('div', { class: 'actions' }, company ? el('a', { href: `#/entreprise/${company.id}` }, el('b', {}, company.name)) : el('b', {}, lead.company_name),
      company && subscriptionPill(company.subscription)),
    company ? el('div', {}, el('p', { class: 'muted small' }, [company.activity, company.city].filter(Boolean).join(', ')),
      company.phone ? el('p', {}, el('a', { class: 'phone', href: `tel:${company.phone.replace(/\s/g, '')}` }, company.phone),
        company.contact_person && ` (${company.contact_person})`) : el('p', { class: 'muted' }, 'Aucun téléphone enregistré.'),
      company.whatsapp && el('p', { class: 'muted small' }, `WhatsApp : ${company.whatsapp}`))
      : el('div', { class: 'stack' }, el('p', { class: 'muted small' }, 'Cette entreprise n’est pas dans votre annuaire.'),
        !lead.erased_at && el('div', { class: 'actions' },
          el('button', { onclick: (e) => busy(e.currentTarget, async () => { await post('add_company', { id: lead.id }); toast('Ajoutée à l’annuaire'); await reload(); }) }, 'Ajouter à l’annuaire'),
          el('button', { onclick: (e) => busy(e.currentTarget, () => linkCompany(data, reload)) }, 'Associer à une existante'))),
    company?.notes.startsWith('Ajoutée automatiquement') && !lead.erased_at && el('div', { class: 'stack' },
      el('p', { class: 'small' }, el('span', { class: 'pill amber' }, 'À vérifier'), ' Nom écrit par le client. Complétez sa fiche, ou :'),
      el('div', {}, el('button', { onclick: (e) => busy(e.currentTarget, () => linkCompany(data, reload)) }, 'C’est une entreprise déjà enregistrée'))),
    !lead.erased_at && el('details', { open: ['ASSIGNED', 'CALL_ATTEMPTED'].includes(lead.status) },
      el('summary', {}, 'Texte pour l’appel'), el('div', { class: 'script' }, script),
      el('button', { onclick: () => copy(script) }, 'Copier le texte')),
    mayShare && companyMessage && el('details', {}, el('summary', {}, 'Message avec les coordonnées du client'),
      el('div', { class: 'script' }, companyMessage),
      el('div', { class: 'actions' }, el('button', { onclick: () => copy(companyMessage) }, 'Copier'),
        target && el('a', { class: 'btn', target: '_blank', rel: 'noopener', href: `https://wa.me/${target}?text=${encodeURIComponent(companyMessage)}` }, 'Ouvrir WhatsApp'))));
}

function chat(data, reload) {
  const { lead, messages, chat: c } = data;
  const delivery = { sent: 'envoyé', delivered: 'reçu', read: 'lu', failed: 'non remis' };
  const input = el('textarea', { placeholder: 'Votre message au client', maxLength: 1000, 'aria-label': 'Message au client' });
  const human = (value, button) => busy(button, async () => { await post('takeover', { id: lead.id, human: value }); await reload(); });
  return el('section', { class: 'card o4' }, el('h2', {}, 'Conversation WhatsApp'),
    messages.length ? el('div', { class: 'chat' }, messages.map((m) => el('div', { class: `msg ${m.direction === 'IN' ? 'in' : m.author ? 'team' : ''}` },
      m.body.replace(/\*([^*\n]+)\*/g, '$1'), el('small', {}, [m.direction === 'IN' ? 'Client' : m.author ? m.author.split('@')[0] : 'Assistant', date(m.created_at), delivery[m.status]].filter(Boolean).join(' · ')))))
      : el('p', { class: 'muted' }, 'Aucun message conservé.'),
    c.open ? el('div', { class: 'reply' }, input,
      el('div', { class: 'actions' },
        el('button', { class: 'primary', onclick: (e) => {
          const b = e.currentTarget;
          if (input.value.trim()) busy(b, async () => { await post('message', { id: lead.id, text: input.value }); toast('Message envoyé'); await reload(); });
        } }, 'Envoyer au client'),
        c.human ? el('button', { onclick: (e) => human(false, e.currentTarget) }, 'Rendre à l’assistant')
          : el('button', { onclick: (e) => human(true, e.currentTarget) }, 'Prendre la main')),
      el('p', { class: 'muted small' }, c.human ? 'Vous avez la main : l’assistant ne répond plus à ce client.' : 'En envoyant un message, vous prenez la main et l’assistant se tait.'))
      : !lead.erased_at && el('p', { class: 'muted small reply' }, 'Réponse fermée : WhatsApp n’autorise un message libre que dans les 24 h suivant celui du client. Appelez-le.'));
}

function side(data, reload) {
  const { lead, consents, events, disclosures, others } = data;
  const note = el('textarea', { placeholder: 'Ajouter une note pour l’équipe', maxLength: 1000, 'aria-label': 'Note' });
  const history = [
    ...events.map((e) => ({ at: e.created_at, title: EVENT[e.kind] ?? e.kind, body: e.body, by: e.author })),
    ...disclosures.map((d) => ({ at: d.created_at, title: 'Coordonnées transmises', body: `${d.company_name}, ${state.boot.labels.channel[d.channel].replace('Par', 'par')}`, by: d.author })),
    { at: lead.created_at, title: 'Demande enregistrée', body: '', by: 'assistant' },
  ].sort((a, b) => b.at.localeCompare(a.at));
  return [
    el('section', { class: 'card' }, el('h2', {}, 'Autorisations du client'),
      consents.length ? el('ul', { class: 'timeline' }, consents.map((c) => el('li', {},
        el('span', { class: `pill ${c.granted ? 'green' : 'red'}` }, c.granted ? 'Oui' : 'Non'), ' ', CONSENT[c.kind]?.(c) ?? c.kind,
        el('small', {}, `${date(c.created_at)}, texte ${c.text_version}`)))) : el('p', { class: 'muted' }, 'Aucune.')),
    el('section', { class: 'card' }, el('h2', {}, 'Historique'),
      !lead.erased_at && el('div', { class: 'stack' }, note, el('div', {}, el('button', { onclick: (e) => {
        const b = e.currentTarget;
        if (note.value.trim()) busy(b, async () => { await post('act', { id: lead.id, do: 'note', note: note.value }); await reload(); });
      } }, 'Ajouter la note'))),
      el('ul', { class: 'timeline' }, history.map((h) => el('li', {}, el('b', {}, h.title), h.body && ` : ${h.body}`,
        el('small', {}, `${date(h.at)}, ${h.by.split('@')[0]}`))))),
    others.length > 0 && el('section', { class: 'card' }, el('h2', {}, 'Autres demandes de ce client'),
      el('ul', { class: 'timeline' }, others.map((o) => el('li', {}, el('a', { href: `#/demande/${o.id}` }, o.reference), ` ${o.company_name} `, statusPill(o.status))))),
    state.boot.admin && !lead.erased_at && el('div', {}, el('button', { class: 'quiet danger', onclick: () => {
      const confirm = el('input', { required: true, autocomplete: 'off', placeholder: lead.reference });
      dialog('Effacer les données personnelles', [
        el('p', {}, 'Le nom, le numéro, le besoin et la conversation seront supprimés définitivement. À utiliser pour une demande de suppression.'),
        field(`Recopiez ${lead.reference}`, confirm)], 'Effacer définitivement',
      async () => { await post('erase', { id: lead.id, confirm: confirm.value }); toast('Données effacées'); await reload(); }, { danger: true });
    } }, 'Effacer les données personnelles…')),
  ];
}

export async function lead(id, reload) {
  const data = await get('lead', { id });
  const { lead: l } = data;
  return [
    el('p', {}, el('a', { href: '#/demandes' }, 'Retour aux demandes')),
    el('div', { class: 'head' }, el('div', {}, el('h1', {}, l.customer_name), el('p', { class: 'muted' }, `${l.reference}, reçue ${ago(l.created_at)}`)),
      el('div', { class: 'actions' }, statusPill(l.status), l.outcome && el('span', { class: 'pill' }, state.boot.labels.outcome[l.outcome]),
        el('button', { onclick: reload }, 'Actualiser'))),
    route(data),
    el('div', { class: 'cols lead' },
      el('div', { class: 'stack' }, nextStep(data, reload), need(data), chat(data, reload)),
      el('div', { class: 'stack' }, companyCard(data, reload), side(data, reload))),
  ];
}
