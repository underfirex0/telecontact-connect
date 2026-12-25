// What an EDICOM agent can do with a request at each step. Pure rules, checked on the server.
export const STATUS = {
  NEW: 'Nouvelle', ASSIGNED: 'Prise en charge', CALL_ATTEMPTED: 'Appel sans réponse', COMPANY_REACHED: 'Entreprise jointe',
  COMPANY_ACCEPTED: 'Entreprise d’accord', COMPANY_DECLINED: 'Entreprise refuse', WAITING_PERMISSION: 'Attente du client',
  ROUTED_SELECTED: 'Transmise', ROUTED_ALTERNATIVE: 'Transmise à un autre pro', PROSPECT_CONTACTED: 'Client contacté',
  CLOSED: 'Clôturée', UNREACHABLE: 'Injoignable', INVALID: 'Invalide',
};
export const OUTCOMES = {
  WON: 'Affaire conclue', SERVED: 'Client servi', NO_FOLLOWUP: 'Sans suite', UNSATISFIED: 'Client insatisfait',
  REFUSED_OTHERS: 'Client refuse d’autres professionnels', STOPPED: 'Retrait du client', NO_COMPANY: 'Aucun professionnel disponible',
};
export const CHANNELS = { PHONE: 'Par téléphone', WHATSAPP: 'Par WhatsApp', EMAIL: 'Par e-mail' };
export const OPEN = (s) => s !== 'CLOSED' && s !== 'INVALID';
export const isSubscriber = (company) => ['ACTIVE', 'TRIAL'].includes(company?.subscription);

const HOUR = 3600e3;
const later = (now, hours) => new Date(now + hours * HOUR).toISOString();
const act = (id, label, extra = {}) => ({ id, label, ...extra });
const CLOSE = () => act('close', 'Clôturer', { quiet: true, fields: ['outcome', 'note?'] });
const INVALID = () => act('invalid', 'Marquer invalide ou doublon', { quiet: true, danger: true, fields: ['note'] });

// Returns the guidance shown to the agent: what to do now, why, and the buttons.
export function guide(lead, { company, attempts = 0, alternatives = 0, maxAlternatives = 3 } = {}) {
  const name = lead.company_name;
  const subscriber = isSubscriber(company);
  const g = (title, why, actions) => ({ title, why, actions });

  if (lead.erased_at) return g('Données effacées', 'Les informations personnelles de cette demande ont été supprimées.', []);
  if (!OPEN(lead.status)) return g('Demande terminée', 'Rouvrez-la seulement si le client revient vers vous.', [act('reopen', 'Rouvrir')]);
  if (lead.stopped_at) {
    return g('Le client a demandé d’arrêter', 'Ne transmettez plus ses informations. Clôturez la demande.', [
      act('close', 'Clôturer la demande', { primary: true, fields: ['outcome', 'note?'] })]);
  }
  switch (lead.status) {
    case 'NEW':
      return g('Prenez cette demande en charge', 'Vos collègues verront que vous vous en occupez.', [
        act('take', 'Je m’en occupe', { primary: true }), INVALID()]);
    case 'ASSIGNED':
    case 'CALL_ATTEMPTED': {
      const actions = [
        act('reached', 'J’ai joint l’entreprise', { primary: !subscriber }),
        act('no_answer', 'Pas de réponse', { fields: ['when', 'note?'] }),
      ];
      if (subscriber) actions.unshift(act('disclose', 'J’ai transmis la demande', { primary: true, fields: ['channel', 'note?'] }));
      if (attempts >= 2) actions.push(act('unreachable', 'Entreprise injoignable', { fields: ['note?'] }));
      actions.push(CLOSE(), INVALID());
      return subscriber
        ? g(`Transmettez la demande à ${name}`, 'Entreprise abonnée et client d’accord : envoyez-lui les informations.', actions)
        : g(attempts ? `Rappelez ${name}` : `Appelez ${name}`,
          `${attempts ? attempts + ' appel(s) sans réponse. ' : ''}Entreprise non abonnée : présentez la demande sans donner les coordonnées du client.`, actions);
    }
    case 'COMPANY_REACHED':
      return g(`Que répond ${name} ?`, 'Ne donnez les coordonnées du client que si elle accepte de répondre.', [
        act('accepts', 'Elle accepte', { primary: true }), act('declines', 'Elle refuse', { fields: ['note'] }), CLOSE()]);
    case 'COMPANY_ACCEPTED':
      return g(`Donnez les coordonnées à ${name}`, 'Le client a autorisé cette transmission.', [
        act('disclose', 'J’ai transmis les coordonnées', { primary: true, fields: ['channel', 'note?'] }), CLOSE()]);
    case 'ROUTED_SELECTED':
    case 'ROUTED_ALTERNATIVE': {
      const actions = [
        act('contacted', 'Le client a été contacté', { primary: true, fields: ['note?'] }),
        act('remind', 'Vérifier plus tard', { fields: ['when'] }),
        act('declines', 'L’entreprise refuse', { fields: ['note'] })];
      if (lead.status === 'ROUTED_ALTERNATIVE' && alternatives < maxAlternatives) {
        actions.push(act('disclose_alt', 'Ajouter un autre professionnel', { fields: ['company', 'channel', 'agreed'] }));
      }
      return g('Vérifiez que le client a été contacté', 'Confirmez auprès de l’entreprise ou du client.', [...actions, CLOSE()]);
    }
    case 'PROSPECT_CONTACTED':
      return g('Clôturez avec le résultat', 'Le résultat alimente vos statistiques.', [
        act('close', 'Clôturer', { primary: true, fields: ['outcome', 'note?'] })]);
    case 'COMPANY_DECLINED':
    case 'UNREACHABLE':
      if (!lead.share_with_others) {
        return g('Demandez l’accord du client', 'Il n’a pas autorisé d’autres professionnels : ne transmettez rien sans son accord.', [
          act('ask_permission', 'J’ai demandé au client', { primary: true, fields: ['note?'] }), CLOSE()]);
      }
      return alternatives < maxAlternatives
        ? g('Proposez un autre professionnel', `Le client l’a autorisé. ${alternatives} sur ${maxAlternatives} déjà contacté(s). Présentez la demande avant de donner les coordonnées.`, [
          act('disclose_alt', 'Transmettre à un autre professionnel', { primary: true, fields: ['company', 'channel', 'agreed'] }), CLOSE()])
        : g('Limite de transmissions atteinte', `${maxAlternatives} professionnels déjà contactés. Informez le client et clôturez.`, [
          act('close', 'Clôturer', { primary: true, fields: ['outcome', 'note?'] })]);
    case 'WAITING_PERMISSION':
      return g('Réponse du client ?', 'Accepte-t-il d’autres professionnels ?', [
        act('permission_yes', 'Il accepte', { primary: true, fields: ['note'] }),
        act('permission_no', 'Il refuse', { fields: ['note?'] })]);
    default:
      return g('Statut inconnu', '', [CLOSE()]);
  }
}

// Turns an allowed action into database changes. Throws a French message when it is not allowed.
export function apply(actionId, lead, input, context) {
  const { user, now = Date.now(), target } = context;
  const note = String(input.note ?? '').trim().slice(0, 1000);
  const current = guide(lead, context);
  const action = current.actions.find((a) => a.id === actionId) ??
    (actionId === 'note' && !lead.erased_at ? { id: 'note', fields: ['note'] } : null);
  if (!action) throw new Error('Cette action n’est plus disponible. Actualisez la page.');
  for (const f of action.fields ?? []) {
    if (f === 'note' && !note) throw new Error('Ajoutez une courte explication.');
    if (f === 'outcome' && !OUTCOMES[input.outcome]) throw new Error('Choisissez un résultat.');
    if (f === 'channel' && !CHANNELS[input.channel]) throw new Error('Choisissez le canal utilisé.');
    if (f === 'when' && !(Date.parse(input.when) > now - HOUR)) throw new Error('Choisissez une date à venir.');
    if (f === 'company' && !target) throw new Error('Choisissez un professionnel.');
    if (f === 'agreed' && input.agreed !== true) throw new Error('Confirmez que le professionnel accepte la demande.');
  }

  const patch = { updated_at: new Date(now).toISOString() };
  const events = [];
  const log = (kind, body) => events.push({ author: user, kind, body });
  const move = (status, next = null) => {
    Object.assign(patch, { status, next_action_at: next });
    log('STATUS', STATUS[status]);
  };
  const result = { patch, events };
  // Anything done on a request also takes it over if nobody had.
  if (!lead.assigned_to && actionId !== 'note') patch.assigned_to = user;

  switch (actionId) {
    case 'take': patch.assigned_to = user; move('ASSIGNED'); break;
    case 'reached': move('COMPANY_REACHED'); log('CALL', note || 'Entreprise jointe'); break;
    case 'no_answer': move('CALL_ATTEMPTED', new Date(input.when).toISOString()); log('NO_ANSWER', note || 'Pas de réponse'); break;
    case 'unreachable': move('UNREACHABLE'); break;
    case 'accepts': move('COMPANY_ACCEPTED'); break;
    case 'declines': move('COMPANY_DECLINED'); break;
    case 'disclose':
      move('ROUTED_SELECTED', later(now, 24));
      result.disclosure = { company_id: lead.company_id ?? null, company_name: lead.company_name, alternative: false, channel: input.channel, author: user };
      break;
    case 'disclose_alt':
      if (target.id === lead.company_id) throw new Error('C’est l’entreprise d’origine.');
      move('ROUTED_ALTERNATIVE', later(now, 24));
      result.disclosure = { company_id: target.id, company_name: target.name, alternative: true, channel: input.channel, author: user };
      break;
    case 'contacted': move('PROSPECT_CONTACTED'); break;
    case 'remind': patch.next_action_at = new Date(input.when).toISOString(); break;
    case 'ask_permission': move('WAITING_PERMISSION'); break;
    case 'permission_yes':
      patch.share_with_others = true;
      move('COMPANY_DECLINED');
      result.consent = { kind: 'OTHER_PROFESSIONALS_LATER', granted: true, text_version: 'agent',
        text_shown: `Accord recueilli par ${user} : ${note}` };
      break;
    case 'permission_no': patch.outcome = 'REFUSED_OTHERS'; move('CLOSED'); break;
    case 'close': patch.outcome = input.outcome; move('CLOSED'); log('OUTCOME', OUTCOMES[input.outcome]); break;
    case 'invalid': move('INVALID'); break;
    case 'reopen': patch.outcome = null; move('ASSIGNED'); break;
  }
  if (note && !['reached', 'no_answer', 'permission_yes'].includes(actionId)) log('NOTE', note);
  return result;
}

const INTENT = { PRICE: 'Demande de prix', INFO: 'Demande d’information', CALLBACK: 'Demande de rappel' };

export function callScript(lead, company) {
  const pitch = isSubscriber(company) ? '' : `

Ce service fait partie de notre nouvelle solution de mise en relation commerciale par WhatsApp.

Vous pouvez continuer à bénéficier de ce service et recevoir directement les demandes qualifiées concernant votre activité en souscrivant à notre offre.

Telecontact ne se limite plus à vous rendre visible : nous vous apportons des opportunités commerciales concrètes.`;
  return `Bonjour,

Nous vous contactons de la part de Telecontact.ma.

Un utilisateur de notre plateforme vient de sélectionner votre entreprise pour une demande concernant : ${lead.need}.

Nous avons recueilli et qualifié sa demande et souhaitons vous mettre en relation avec lui.${pitch}`;
}

// The only client details a business receives.
export const companyMessage = (lead) => `Telecontact.ma – demande ${lead.reference}
${INTENT[lead.intent] ?? ''}
Besoin : ${lead.need}
Client : ${lead.customer_name}
Téléphone : +${lead.contact_phone}
Merci de le contacter uniquement au sujet de cette demande.`;

// Which pile a request belongs to on the "À faire" screen.
export function bucket(lead, now = Date.now()) {
  if (!OPEN(lead.status)) return lead.client_msg_at ? 'now' : 'done';
  if (lead.client_msg_at || lead.stopped_at) return 'now';
  if (lead.status === 'WAITING_PERMISSION') return 'waiting';
  if (lead.next_action_at && Date.parse(lead.next_action_at) > now) return 'later';
  return 'now';
}
