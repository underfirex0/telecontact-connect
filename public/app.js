// Shell, login and navigation.
import { el, get, post, state, field, toast, LoggedOut } from './ui.js';
import { todo, leads } from './views/lists.js';
import { lead } from './views/lead.js';
import { companies, company } from './views/companies.js';
import { stats, settings } from './views/stats.js';

const app = document.getElementById('app');
const NAV = [['', 'À faire'], ['demandes', 'Demandes'], ['entreprises', 'Entreprises'], ['statistiques', 'Statistiques'], ['reglages', 'Réglages']];
const ROUTES = { '': todo, demandes: leads, demande: lead, entreprises: companies, entreprise: company, statistiques: stats, reglages: settings };
const PARENT = { demande: 'demandes', entreprise: 'entreprises' };

let main, side, turn = 0;

function showLogin() {
  main = null;
  turn++;
  const email = el('input', { type: 'email', autocomplete: 'username', required: true });
  const password = el('input', { type: 'password', autocomplete: 'current-password', required: true });
  const error = el('div', { class: 'error', role: 'alert' });
  const button = el('button', { class: 'primary' }, 'Se connecter');
  app.replaceChildren(el('div', { class: 'login-page' }, el('form', { class: 'card login', onsubmit: async (e) => {
    e.preventDefault();
    button.disabled = true;
    try { await post('login', { email: email.value, password: password.value }); state.boot = null; await route(); }
    catch (err) { error.textContent = err.message; }
    button.disabled = false;
  } }, el('div', {}, el('h1', {}, 'Telecontact Connect'), el('p', { class: 'muted' }, 'Espace de l’équipe EDICOM')),
  field('Email', email), field('Mot de passe', password), error, button)));
  email.focus();
}

function shell(section) {
  if (!main) {
    main = el('main', { id: 'main', tabIndex: -1 });
    side = el('nav', { class: 'side', 'aria-label': 'Navigation' });
    app.replaceChildren(el('div', { class: 'shell' }, side, main));
  }
  const active = PARENT[section] ?? section;
  side.replaceChildren(
    el('div', { class: 'brand' }, 'Telecontact Connect', el('span', {}, 'Mise en relation, par EDICOM')),
    ...NAV.map(([path, label]) => el('a', { href: '#/' + path, 'aria-current': active === path ? 'page' : null }, label,
      path === '' && state.boot.todo > 0 && el('span', { class: 'badge' }, state.boot.todo))),
    el('div', { class: 'me' }, state.boot.user, el('button', { onclick: async () => {
      await post('logout').catch(() => {});
      state.boot = null;
      showLogin();
    } }, 'Se déconnecter')));
  document.title = (state.boot.todo ? `(${state.boot.todo}) ` : '') + 'Telecontact Connect';
}

// Draws the current page. A quiet refresh keeps the scroll position and shows nothing while loading.
export async function route({ quiet = false } = {}) {
  const [, section = '', id] = location.hash.split('/');
  const view = ROUTES[section] ?? todo;
  const mine = ++turn;
  try {
    if (!state.boot) state.boot = await get('boot');
    else get('boot').then((b) => { state.boot = b; if (mine === turn && main) shell(section); }).catch(() => {});
    shell(section);
    if (!quiet) main.replaceChildren(el('p', { class: 'muted' }, 'Chargement…'));
    const content = await view(id, () => route({ quiet: true }));
    if (mine !== turn) return;
    const scroll = window.scrollY;
    main.replaceChildren(...[content].flat(3).filter(Boolean));
    main.querySelectorAll('.chat').forEach((c) => { c.scrollTop = c.scrollHeight; });
    window.scrollTo(0, quiet ? scroll : 0);
  } catch (error) {
    if (error instanceof LoggedOut || mine !== turn) return;
    if (quiet) return toast(error.message, true);
    if (!main) return app.replaceChildren(el('p', { class: 'error' }, error.message));
    main.replaceChildren(el('div', { class: 'empty' }, el('h2', {}, 'La page n’a pas pu être chargée'), el('p', {}, error.message),
      el('button', { onclick: () => route() }, 'Réessayer')));
  }
}

addEventListener('logged-out', () => { state.boot = null; showLogin(); });
addEventListener('hashchange', () => { document.querySelector('dialog')?.close(); route(); });
// New requests appear by themselves on the list screens.
setInterval(() => {
  const section = location.hash.split('/')[1] ?? '';
  if (main && !document.hidden && ['', 'demandes'].includes(section) && !document.querySelector('dialog') &&
    !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) route({ quiet: true });
}, 30000);
route();
