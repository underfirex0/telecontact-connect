// Numbers from real activity only, and the settings.
import { el, get, post, state, busy, head, field, select, toast, date, INTENT } from '../ui.js';

let days = 30;

function bars(rows, total) {
  const max = total ?? Math.max(1, ...rows.map((r) => r[1]));
  if (!rows.length) return el('p', { class: 'muted' }, 'Pas encore de données.');
  return el('div', { class: 'bars' }, rows.map(([label, n]) => {
    const fill = el('div');
    fill.style.width = `${max ? Math.min(100, (n / max) * 100) : 0}%`;
    return el('div', { class: 'bar' }, el('span', { class: 'clip', title: label }, label), el('div', { class: 'track' }, fill), el('span', { class: 'n' }, n));
  }));
}
const card = (title, content) => el('section', { class: 'card' }, el('h2', {}, title), content);
const stat = (n, label) => el('div', { class: 'card stat' }, el('b', {}, n), el('span', {}, label));
const duration = (m) => (m === null ? '—' : m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} j`);

export async function stats(_, reload) {
  const s = await get('stats', { days });
  const value = Object.fromEntries(s.funnel);
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)} %` : '—');
  return [
    head('Statistiques', 'Calculées sur l’activité réelle de la période.',
      select({ 7: '7 derniers jours', 30: '30 derniers jours', 90: '90 derniers jours' }, String(days),
        { 'aria-label': 'Période', onchange: (e) => { days = Number(e.target.value); reload(); } })),
    el('div', { class: 'stats' },
      stat(value['Demandes enregistrées'], 'demandes enregistrées'),
      stat(pct(value['Autorisation accordée'], value['Autorisation accordée'] + s.refusals), 'acceptent la transmission'),
      stat(duration(s.medianMinutes), 'avant le premier appel (médiane)'),
      stat(s.nonSubscribersCalled, 'entreprises non abonnées appelées'),
      stat(s.alternatives, 'envois à un autre professionnel')),
    el('div', { class: 'stack' },
      card('Du clic au client contacté', bars(s.funnel)),
      el('div', { class: 'pairs' },
        card('Par type de demande', s.intents.some((i) => i[1]) ? el('dl', {}, s.intents.map(([i, started, done]) => [el('dt', {}, INTENT[i]), el('dd', {}, `${done} terminée(s) sur ${started} (${pct(done, started)})`)])) : el('p', { class: 'muted' }, 'Pas encore de données.')),
        card('Résultats des demandes clôturées', bars(s.outcomes)),
        card('Entreprises les plus demandées', bars(s.companies)),
        card('Villes', bars(s.cities)),
        card('Activités', bars(s.activities)))),
  ];
}

export async function settings(_, reload) {
  const s = state.boot.settings;
  const max = el('input', { type: 'number', min: 1, max: 10, value: s.maxAlternatives, disabled: !state.boot.admin });
  const hours = el('input', { type: 'number', min: 1, max: 72, value: s.responseHours, disabled: !state.boot.admin });
  const access = state.boot.admin ? (await get('access')).rows : [];
  return [
    head('Réglages'),
    el('div', { class: 'cols' },
      el('section', { class: 'card stack' }, el('h2', {}, 'Règles de traitement'),
        field('Professionnels supplémentaires au maximum, par demande', max),
        field('Une nouvelle demande est « en retard » après (heures)', hours),
        state.boot.admin ? el('div', {}, el('button', { class: 'primary', onclick: (e) => busy(e.currentTarget, async () => {
          await post('save_settings', { maxAlternatives: max.value, responseHours: hours.value });
          state.boot = null;
          toast('Réglages enregistrés');
          await reload();
        }) }, 'Enregistrer')) : el('p', { class: 'muted' }, 'Seul un administrateur peut les modifier.')),
      el('section', { class: 'card' }, el('h2', {}, 'Accès de l’équipe'),
        el('p', {}, 'Les comptes sont créés dans Supabase (Authentication). Les emails autorisés sont listés dans Vercel, dans CRM_EMAILS ; les administrateurs dans CRM_ADMINS.'))),
    state.boot.admin && el('section', {}, el('div', { class: 'group' }, el('h2', {}, 'Qui a consulté les demandes'), el('span', { class: 'muted small' }, '100 dernières consultations')),
      el('div', { class: 'list' }, access.map((r) => el('a', { class: 'item', href: `#/demande/${r.lead_id}` },
        el('b', {}, r.author), el('span', {}, `${r.kind === 'ERASE' ? 'a effacé' : 'a ouvert'} ${r.reference ?? ''}`), el('span', { class: 'end muted small' }, date(r.created_at)))))),
  ];
}
