// Leads des publicités (Meta, Google) → table `leads`, logique pure testée par vitest (26/11/2026).
// Deux formes acceptées :
//  1. Google Ads (formulaire à prospects, « webhook ») : { lead_id, user_column_data: [{ column_id, column_name, string_value }], campaign_id, form_id, google_key, is_test }
//  2. Forme simple (Make, Zapier, n8n, Meta via un connecteur…) : { source, nom, prenom, telephone, email, plaque, adresse, code_postal, ville, campagne, annonce, formulaire, id }
//     ou { field_data: [{ name, values: [] }] } (forme Meta).
// Le minimum : un téléphone, un e-mail OU une plaque.

export interface LeadPub {
  source: string; contact_nom: string | null; contact_prenom: string | null; telephone: string | null; email: string | null; plaque: string | null
  ville: string | null; code_postal: string | null; campagne: string | null; annonce: string | null; formulaire: string | null; plateforme: string | null
  external_id: string | null; notes: string | null; vehicule: string | null; dommage: string | null
}

const norm = (h: string) => h.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
const ALIAS: Record<string, string[]> = {
  telephone: ['phone_number', 'phone', 'telephone', 'tel', 'mobile', 'portable', 'numero', 'numero_de_telephone', 'work_phone'],
  nom: ['full_name', 'nom_complet', 'name', 'nom_et_prenom', 'nom_prenom'],
  prenom: ['first_name', 'prenom'], nomfam: ['last_name', 'nom', 'nom_de_famille'],
  email: ['email', 'e_mail', 'courriel', 'adresse_e_mail', 'work_email', 'adresse_email'],
  plaque: ['plaque', 'immatriculation', 'plaque_d_immatriculation', 'plaque_immatriculation', 'license_plate', 'numero_d_immatriculation', 'vehicle_registration'],
  ville: ['city', 'ville', 'commune'], cp: ['postal_code', 'code_postal', 'zip', 'zip_code', 'cp'],
  adresse: ['street_address', 'adresse', 'address'],
  vehicule: ['vehicule', 'vehicle', 'modele', 'vehicle_model', 'marque_et_modele', 'voiture'],
  dommage: ['dommage', 'vitrage', 'element', 'elements_endommages', 'type_de_dommage'],
  campagne: ['campaign_name', 'campagne', 'campaign', 'utm_campaign'], annonce: ['ad_name', 'annonce', 'creative_id'], formulaire: ['form_name', 'formulaire', 'form_id'],
  plateforme: ['platform', 'plateforme'], external: ['lead_id', 'leadgen_id', 'id'], source: ['source', 'utm_source'],
}
const TECH = new Set(['google_key', 'api_version', 'is_test', 'gcl_id', 'adgroup_id', 'campaign_id', 'user_column_data', 'field_data', 'secret', 'key'])
const propre = (v: unknown, max: number): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max)

/** Aplatit le corps reçu en { clé normalisée: valeur } */
export function aplatir(b: Record<string, unknown>): Record<string, string> {
  const n: Record<string, string> = {}
  for (const [k, v] of Object.entries(b)) if (!TECH.has(k) && (typeof v === 'string' || typeof v === 'number')) n[norm(k)] = propre(v, 500)
  for (const c of Array.isArray(b.user_column_data) ? b.user_column_data as Record<string, unknown>[] : []) {
    const val = propre(c?.string_value, 500); if (!val) continue
    const id = norm(propre(c?.column_id, 80)), nom = norm(propre(c?.column_name, 80))
    if (id && !id.startsWith('question') && !id.startsWith('custom')) n[id] = val
    if (nom) n[nom] = n[nom] ?? val
  }
  for (const f of Array.isArray(b.field_data) ? b.field_data as Record<string, unknown>[] : []) {
    const nom = norm(propre(f?.name, 80)), val = Array.isArray(f?.values) ? (f.values as unknown[]).map((x) => propre(x, 300)).filter(Boolean).join(', ') : ''
    if (nom && val) n[nom] = val
  }
  return n
}

export const plaqueNette = (p: string) => p.toUpperCase().replace(/[^A-Z0-9]/g, '')
/** Plaque française « AB-123-CD » (ou ancienne 1234 AB 75) : remise en forme, sinon telle quelle (12 caractères max) */
export function formaterPlaque(p: string): string | null {
  const x = plaqueNette(p)
  if (!x) return null
  const m = /^([A-Z]{2})(\d{3})([A-Z]{2})$/.exec(x)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : x.slice(0, 12)
}

export function versLead(b: Record<string, unknown>, sourceParDefaut: string): { ok: true; lead: LeadPub; test: boolean } | { ok: false; raison: string } {
  const n = aplatir(b)
  const pick = (k: string) => { for (const a of ALIAS[k]!) if (n[a]) return n[a]!; return '' }
  const tel = pick('telephone').replace(/^p:/i, '').trim()
  const telOk = tel.replace(/\D/g, '').length >= 9 ? tel.slice(0, 30) : ''
  const email = pick('email').toLowerCase()
  const emailOk = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(email) ? email : ''
  const plaque = formaterPlaque(pick('plaque'))
  if (!telOk && !emailOk && !plaque) return { ok: false, raison: 'ni téléphone, ni e-mail, ni plaque' }
  let prenom = pick('prenom'), nom = pick('nomfam')
  const complet = pick('nom')
  if (!prenom && !nom && complet) { const p = complet.split(/\s+/); prenom = p.length > 1 ? p[0]! : ''; nom = p.length > 1 ? p.slice(1).join(' ') : complet }
  const s = (pick('source') || sourceParDefaut).toLowerCase()
  const source = /google|gclid|adwords/.test(s) ? 'Google Ads' : /meta|facebook|instagram|fb|ig/.test(s) ? 'Meta Ads' : sourceParDefaut
  const connus = new Set(Object.values(ALIAS).flat())
  const autres = Object.entries(n).filter(([k, v]) => v && !connus.has(k) && !['column_id', 'string_value', 'column_name'].includes(k)).map(([k, v]) => `${k.replace(/_/g, ' ')} : ${v}`)
  const adresse = pick('adresse')
  return { ok: true, test: b.is_test === true, lead: {
    source, contact_nom: nom.slice(0, 120) || null, contact_prenom: prenom.slice(0, 120) || null, telephone: telOk || null, email: emailOk || null, plaque,
    ville: pick('ville').slice(0, 120) || null, code_postal: pick('cp').replace(/\s/g, '').slice(0, 10) || null,
    campagne: (pick('campagne') || (b.campaign_id != null ? `Campagne ${propre(b.campaign_id, 40)}` : '')).slice(0, 300) || null,
    annonce: pick('annonce').slice(0, 300) || null, formulaire: pick('formulaire').slice(0, 300) || null, plateforme: pick('plateforme').slice(0, 40) || null,
    external_id: pick('external').slice(0, 100) || null, vehicule: pick('vehicule').slice(0, 200) || null, dommage: pick('dommage').slice(0, 200) || null,
    notes: [adresse ? `adresse : ${adresse}` : '', ...autres].filter(Boolean).join('\n').slice(0, 3500) || null,
  } }
}
