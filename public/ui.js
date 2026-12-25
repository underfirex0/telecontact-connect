// Shared helpers. All text is inserted as text, never as HTML.
export const state = { boot: null };

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  return node;
}

export class LoggedOut extends Error {}

async function request(url, options) {
  let res;
  try { res = await fetch(url, options); } catch { throw new Error('Connexion impossible. Vérifiez internet.'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !options?.login) { dispatchEvent(new Event('logged-out')); throw new LoggedOut(); }
  if (!res.ok) throw new Error(data.error || 'Erreur');
  return data;
}
export const get = (view, params = {}) => request('/api/crm?' + new URLSearchParams({ view, ...params }));
export const post = (action, body = {}) => request('/api/crm', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, action }), login: action === 'login',
});

export function toast(message, bad = false) {
  let box = document.getElementById('toasts');
  if (!box) document.body.append(box = el('div', { id: 'toasts', role: 'status' }));
  const t = el('div', { class: 'toast' + (bad ? ' bad' : '') }, message);
  box.replaceChildren(t);
  setTimeout(() => t.remove(), bad ? 6000 : 3500);
}

// Runs an action from a button: disables it, shows problems, never fails silently.
export async function busy(button, run) {
  if (button) button.disabled = true;
  try { return await run(); } catch (e) { if (!(e instanceof LoggedOut)) toast(e.message, true); } finally { if (button) button.disabled = false; }
}

export function dialog(title, body, submitLabel, onSubmit, { danger } = {}) {
  const error = el('div', { class: 'error', role: 'alert' });
  const submit = el('button', { class: 'primary', type: 'submit' }, submitLabel);
  const box = el('dialog', { 'aria-label': title }, el('form', { onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    try { await onSubmit(); box.close(); } catch (err) { if (err instanceof LoggedOut) box.close(); else error.textContent = err.message; }
    submit.disabled = false;
  } },
  el('h2', { class: danger ? 'error' : '' }, title), body, error,
  el('div', { class: 'actions' }, el('button', { type: 'button', onclick: () => box.close() }, 'Annuler'), submit)));
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
  return box;
}

export const field = (label, control) => el('label', { class: 'field' }, label, control);
export const select = (map, value, props = {}, placeholder) => el('select', props,
  placeholder && el('option', { value: '' }, placeholder),
  Object.entries(map).map(([v, t]) => el('option', { value: v, selected: v === value }, t)));

export const date = (s) => new Date(s).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export function ago(s) {
  const min = Math.round((Date.now() - Date.parse(s)) / 60000);
  if (min < 1) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  if (min < 1440) return `il y a ${Math.round(min / 60)} h`;
  return `il y a ${Math.round(min / 1440)} j`;
}
export const phone = (p) => (p ? (p.startsWith('+') || p.startsWith('0') ? p : '+' + p) : '—');
export const waDigits = (p) => String(p ?? '').replace(/\D/g, '').replace(/^0(?=[5-7]\d{8}$)/, '212');

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copié'); } catch { toast('Copie impossible : sélectionnez le texte.', true); }
}

export const INTENT = { PRICE: 'Prix / devis', INFO: 'Information', CALLBACK: 'Rappel' };
const TONE = { NEW: 'yellow', ASSIGNED: 'blue', CALL_ATTEMPTED: 'amber', COMPANY_REACHED: 'blue', COMPANY_ACCEPTED: 'green',
  COMPANY_DECLINED: 'red', WAITING_PERMISSION: 'amber', ROUTED_SELECTED: 'green', ROUTED_ALTERNATIVE: 'green',
  PROSPECT_CONTACTED: 'green', UNREACHABLE: 'red', INVALID: 'red' };
export const statusPill = (s) => el('span', { class: `pill ${TONE[s] ?? ''}` }, state.boot.labels.status[s] ?? s);
export const SUBSCRIPTION = { NONE: 'Non abonnée', TRIAL: 'En essai', ACTIVE: 'Abonnée', PAUSED: 'En pause' };
export const subscriptionPill = (s) => el('span', { class: `pill ${s === 'ACTIVE' || s === 'TRIAL' ? 'green' : ''}` }, SUBSCRIPTION[s] ?? s);

export const head = (title, sub, ...actions) => el('div', { class: 'head' },
  el('div', {}, el('h1', {}, title), sub && el('p', { class: 'muted' }, sub)), el('div', { class: 'actions' }, actions));
export const empty = (title, text, ...actions) => el('div', { class: 'empty' }, el('h2', {}, title), el('p', { class: 'muted' }, text), actions);
