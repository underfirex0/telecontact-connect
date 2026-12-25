// The approved customer journey. Pure logic: no network, no database.
export const PRIVACY_URL = 'https://www.telecontact.ma/service_whatsapp';
export const CONSENT_VERSION = 'fr-v1';

const clean = (s) => String(s ?? '').replace(/[*_~`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 300);
const first = (name) => name.split(' ')[0];
// What survives a refusal: no personal answers, only which company the visitor came for.
const bare = (d) => ({ wa: d.wa, company: d.company, ...(d.companyId && { companyId: d.companyId }) });
export const mask = (p) => '+' + p.slice(0, 4) + ' ••• ••• ' + p.slice(-2);

const text = (body) => ({ type: 'text', body });
const buttons = (body, list, footer) => ({ type: 'buttons', body, list, footer });
const list = (body, rows) => ({ type: 'list', body, rows });
const skippable = (body) => buttons(body, [['skip', 'PASSER']]);

const consentText = (d) => `Merci ${first(d.name)} !

Afin de traiter votre demande, nous vous proposons de transmettre les informations que vous venez de communiquer à *${d.company}*, afin que celle-ci puisse vous contacter au sujet de votre besoin.

Vos données seront traitées conformément à notre politique de confidentialité.

Consultez notre Politique de protection des données personnelles :
${PRIVACY_URL}

En appuyant sur le premier bouton, vous confirmez : « J'ACCEPTE ET J'ENVOIE MA DEMANDE ».`;

const OTHERS = `Souhaitez-vous également que Telecontact vous propose d'autres professionnels susceptibles de répondre à votre besoin, si cette entreprise ne peut pas vous satisfaire ?

En choisissant OUI : « Oui, j'accepte d'être mis en relation avec d'autres professionnels référencés sur Telecontact. »`;

const CALLBACK_TIMES = { t_asap: 'Dès que possible', t_today: "Aujourd'hui", t_tomorrow: 'Demain', t_other: 'Autre moment' };

const PROMPTS = {
  WELCOME: (d) => buttons(`Bonjour et bienvenue sur Telecontact.ma !

${d.company ? `Vous souhaitez contacter *${d.company}*.

Nous allons recueillir votre demande et faciliter votre mise en relation avec cette entreprise.`
  : 'Nous allons recueillir votre demande et faciliter votre mise en relation avec un professionnel.'}

*Souhaitez-vous poursuivre ?*

Vous échangez avec l'assistant Telecontact, un service opéré par EDICOM, et non directement avec l'entreprise.`, [['continue', 'OUI, CONTINUER']], PRIVACY_URL),
  INTENT: () => list("*Quel est votre besoin aujourd'hui ?*\n\nChoisissez une option :", [
    ['intent_price', 'Demander un prix / devis'],
    ['intent_info', 'Demander une information'],
    ['intent_callback', 'Être rappelé'],
  ]),
  PRODUCT: (d) => text(`Parfait ! Quel produit ou service recherchez-vous${d.company ? ` auprès de *${d.company}*` : ''} ?`),
  QUANTITY: () => skippable('Merci ! Quelle quantité souhaitez-vous ?'),
  CITY: () => skippable('Merci ! Pour mieux orienter votre demande, pouvez-vous nous préciser votre ville ou votre localisation ?'),
  DETAILS: () => skippable('Avez-vous des précisions supplémentaires à communiquer ?'),
  QUESTION: (d) => text(`Bien sûr ! Quelle information souhaitez-vous obtenir${d.company ? ` auprès de *${d.company}*` : ''} ?`),
  PRECISION: () => skippable('Merci ! Souhaitez-vous ajouter une précision à votre demande ?'),
  REASON: (d) => text(`Bien sûr ! Pour mieux vous orienter, pouvez-vous nous préciser la raison de votre demande et le sujet sur lequel vous souhaitez être rappelé${d.company ? ` par *${d.company}*` : ''} ?`),
  WHEN: () => list('Quand souhaitez-vous être rappelé ?', Object.entries(CALLBACK_TIMES)),
  WHEN_TEXT: () => text('Quand souhaitez-vous être rappelé ?'),
  NAME: () => text('Merci pour ces précisions ! Comment pouvons-nous vous appeler ?\n\nMerci de nous indiquer votre nom et prénom.'),
  PHONE: (d) => buttons(`Merci ${first(d.name)} !

Nous avons identifié votre numéro WhatsApp : *${mask(d.wa)}*.

Souhaitez-vous être contacté sur ce numéro ?`, [['phone_ok', 'CONFIRMER'], ['phone_other', 'AUTRE NUMÉRO']]),
  PHONE_INPUT: () => text('Merci de saisir le numéro à utiliser, avec l\'indicatif du pays (exemple : +212 6 12 34 56 78).'),
  PHONE_NEW: (d) => buttons(`Souhaitez-vous ${d.company ? `que *${d.company}* vous contacte` : 'être contacté'} au *+${d.newPhone}* ?`, [['phone_ok', 'CONFIRMER'], ['phone_other', 'AUTRE NUMÉRO']]),
  COMPANY: () => text('Dernière question : quelle entreprise souhaitez-vous contacter ?\n\nÉcrivez son nom.'),
  CONSENT: (d) => buttons(consentText(d), [['consent_yes', "J'ACCEPTE ET ENVOIE"], ['consent_no', 'JE REFUSE']]),
  OTHERS: () => buttons(OTHERS, [['others_yes', 'OUI'], ['others_no', 'NON']]),
  DONE: (d) => text(`Votre demande est enregistrée sous la référence *${d.reference}*.\n\nPour une nouvelle demande, écrivez NOUVELLE.`),
  CLOSED: () => text('Pour une nouvelle demande, écrivez NOUVELLE.'),
};

export function needOf(d) {
  const parts = d.intent === 'PRICE'
    ? [d.product, d.quantity && `quantité : ${d.quantity}`, d.city && `ville : ${d.city}`, d.details]
    : d.intent === 'INFO' ? [d.question, d.precision]
    : [d.reason, d.when && `rappel souhaité : ${d.when}`];
  return parts.filter(Boolean).join(' · ');
}

export const confirmation = (d, reference) => text(`Bonjour ${first(d.name)},

Votre demande a bien été enregistrée sous la référence :

*${reference}*

*Entreprise sélectionnée :* ${d.company}

*Votre besoin :* ${needOf(d)}

*Votre numéro de contact :* +${d.phone}

L'équipe Telecontact prend en charge votre demande et va faciliter votre mise en relation avec le professionnel concerné.

Vous serez informé de son évolution.

Merci d'avoir choisi Telecontact.ma !

Service de mise en relation opéré par EDICOM.`);

const consent = (kind, granted, d) => ({
  kind,
  granted,
  company_name: d.company,
  text_version: CONSENT_VERSION,
  text_shown: kind === 'SELECTED_COMPANY' ? consentText(d) : OTHERS,
  data_shared: 'nom, numéro de contact, description du besoin',
});

export const start = (wa, company, extra = {}) => ({ state: 'WELCOME', data: { wa, company, ...extra } });
export const prompt = (conv) => PROMPTS[conv.state](conv.data);

// input: { button?: id, text?: string }
// returns { state, data, out: [messages], consent?, createLead?, refused? }
export function step(conv, input) {
  const d = { ...conv.data };
  const { button } = input;
  const value = button ? '' : clean(input.text);
  const go = (state, extra = {}) => ({ state, data: d, out: [PROMPTS[state](d)], ...extra });
  const again = (hint) => ({ state: conv.state, data: d, out: [...(hint ? [text(hint)] : []), PROMPTS[conv.state](d)] });
  const keep = (field, next) => (value ? ((d[field] = value), go(next)) : again());
  const optional = (field, next) => (button === 'skip' ? go(next) : keep(field, next));

  if (/^stop$/i.test(value)) {
    return { state: 'CLOSED', data: bare(d), refused: true,
      out: [text("C'est noté. Nous arrêtons ici et rien n'est transmis. Pour une nouvelle demande, écrivez NOUVELLE.")] };
  }

  switch (conv.state) {
    case 'WELCOME': return button === 'continue' ? go('INTENT') : again();
    case 'INTENT': {
      const next = { intent_price: ['PRICE', 'PRODUCT'], intent_info: ['INFO', 'QUESTION'], intent_callback: ['CALLBACK', 'REASON'] }[button];
      if (!next) return again();
      d.intent = next[0];
      return go(next[1]);
    }
    case 'PRODUCT': return keep('product', 'QUANTITY');
    case 'QUANTITY': return optional('quantity', 'CITY');
    case 'CITY': return optional('city', 'DETAILS');
    case 'DETAILS': return optional('details', 'NAME');
    case 'QUESTION': return keep('question', 'PRECISION');
    case 'PRECISION': return optional('precision', 'NAME');
    case 'REASON': return keep('reason', 'WHEN');
    case 'WHEN':
      if (button === 't_other') return go('WHEN_TEXT');
      if (CALLBACK_TIMES[button]) { d.when = CALLBACK_TIMES[button]; return go('NAME'); }
      return keep('when', 'NAME');
    case 'WHEN_TEXT': return keep('when', 'NAME');
    case 'NAME':
      if (!/^\p{L}[\p{L}\p{M} .'’-]{1,79}$/u.test(value)) return again('Je n\'ai pas pu lire votre nom.');
      d.name = value;
      return go('PHONE');
    case 'PHONE':
    case 'PHONE_NEW':
      if (button === 'phone_other') return go('PHONE_INPUT');
      if (button !== 'phone_ok') return again();
      d.phone = conv.state === 'PHONE' ? d.wa : d.newPhone;
      return go(d.company ? 'CONSENT' : 'COMPANY');
    case 'COMPANY': {
      const name = value.slice(0, 80);
      if (!/\p{L}.*\p{L}|\p{L}.*\d|\d.*\p{L}/u.test(name)) return again('Je n\'ai pas pu lire le nom de l\'entreprise.');
      d.company = name;
      d.typed = true;
      return go('CONSENT');
    }
    case 'PHONE_INPUT': {
      const raw = value.replace(/[\s().-]/g, '');
      const m = /^(?:\+|00)([1-9]\d{7,14})$/.exec(raw);
      if (!m || (m[1].startsWith('212') && !/^212[5-7]\d{8}$/.test(m[1]))) return again('Ce numéro ne semble pas valide.');
      d.newPhone = m[1];
      return go('PHONE_NEW');
    }
    case 'CONSENT':
      if (button === 'consent_yes') return go('OTHERS', { consent: consent('SELECTED_COMPANY', true, d) });
      if (button === 'consent_no') {
        return { state: 'CLOSED', data: bare(d), refused: true,
          consent: consent('SELECTED_COMPANY', false, d),
          out: [text("Merci. Votre demande n'est transmise à aucune entreprise. Pour une nouvelle demande, écrivez NOUVELLE.")] };
      }
      return again();
    case 'OTHERS':
      if (button !== 'others_yes' && button !== 'others_no') return again();
      d.others = button === 'others_yes';
      return { state: 'DONE', data: d, out: [], createLead: true, consent: consent('OTHER_PROFESSIONALS', d.others, d) };
    default: return again();
  }
}
