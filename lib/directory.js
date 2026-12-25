// Finding and adding companies by the name a client wrote.
import { all, insert } from './db.js';

// Written in the notes of a company added from a request. Removed once the team edits the company.
export const TO_CHECK = 'Ajoutée automatiquement depuis une demande, à vérifier.';

export const norm = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const named = async (name, filter = '') => (await all(`companies?select=id,name,city${filter}`)).filter((c) => norm(c.name) === norm(name));

// Exact name (accents, capitals and punctuation aside). Two with the same name:
// the one in the client's city, otherwise the team decides.
export async function inDirectory(name, city) {
  const same = await named(name, '&active=is.true');
  const found = same.length > 1 ? same.filter((c) => city && norm(c.city) === norm(city)) : same;
  return found.length === 1 ? { company: found[0].name, companyId: found[0].id } : null;
}

// Adds the company when no company at all has this name. Returns its id, or null.
export async function addToDirectory(name) {
  if (norm(name).length < 2 || (await named(name)).length) return null;
  return (await insert('companies', { name: String(name).slice(0, 80), notes: TO_CHECK })).id;
}
