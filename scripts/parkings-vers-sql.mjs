/*
 * Convertit la liste des parkings (parkings-couverts-idf.json, ou parkings-verifies.json après passage de l'agent vérificateur) en SQL.
 * Usage :  node scripts/parkings-vers-sql.mjs scripts/parkings-couverts-idf.json > supabase/47_parkings_donnees.sql
 *          node scripts/parkings-vers-sql.mjs parkings-verifies.json > maj-parkings.sql   (puis coller dans le SQL Editor de Supabase)
 * Rejouable : un parking déjà présent est mis à jour (statut, hauteur, places, vérification) SAUF s'il est « terrain » (validé sur place) ou « ko ».
 */
import fs from 'node:fs'

const fichier = process.argv[2] || 'scripts/parkings-couverts-idf.json'
const parkings = JSON.parse(fs.readFileSync(fichier, 'utf8'))
const q = (v) => (v == null || v === '' ? 'null' : `'${String(v).replace(/'/g, "''")}'`)
const n = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? 'null' : String(Number(v)))
const STATUTS = ['confirme', 'officiel', 'osm', 'a_verifier', 'terrain', 'ko']
const TYPES = ['Souterrain', 'À étages', 'Couvert']

const lignes = parkings.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && p.nom).map((p) => {
  const v = p.verification ?? {}
  const statut = STATUTS.includes(p.statut) ? p.statut : 'a_verifier'
  const src = `array[${(p.src ?? []).map(q).join(', ')}]::text[]`
  return `(${q(p.nom)}, ${q(p.commune)}, ${q(p.dep)}, ${n(p.lat)}, ${n(p.lon)}, ${q(TYPES.includes(p.type) ? p.type : 'Souterrain')}, ${n(p.h)}, ${n(p.cap)}, ${src}, ${q(statut)}, ${v.date ? q(v.date) : 'null'}::date, ${q(v.source_url)}, ${q(v.remarque)})`
})
const out = [`-- Parkings couverts d'Île-de-France (${lignes.length}), généré par scripts/parkings-vers-sql.mjs. Rejouable.`,
  'insert into public.parkings (nom, commune, dep, lat, lon, type, hauteur_cm, places, sources, statut, verifie_le, verif_source, remarque) values']
out.push(lignes.join(',\n'))
out.push(`on conflict (nom, commune, lat, lon) do update set
  statut = excluded.statut, hauteur_cm = coalesce(public.parkings.hauteur_cm, excluded.hauteur_cm), places = coalesce(public.parkings.places, excluded.places),
  sources = (select array(select distinct unnest(public.parkings.sources || excluded.sources))),
  verifie_le = excluded.verifie_le, verif_source = excluded.verif_source, remarque = coalesce(excluded.remarque, public.parkings.remarque)
  where public.parkings.statut not in ('terrain', 'ko');`)
console.log(out.join('\n'))
