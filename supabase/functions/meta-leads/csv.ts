type LeadKind = 'partenaire' | 'client'

// Lecture d'un export CSV (Meta Leads Center, ou fichier maison) : séparateur détecté, guillemets, BOM, CRLF.
export function parseCsv(text: string): Record<string, string>[] {
  const t = text.replace(/^\uFEFF/, '')
  const first = t.split(/\r?\n/, 1)[0] ?? ''
  const delim = [',', ';', '\t'].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += c }
    else if (c === '"') q = true
    else if (c === delim) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = [] }
    else cell += c
  }
  row.push(cell); if (row.some((x) => x.trim() !== '')) rows.push(row)
  if (rows.length < 2) return []
  const head = rows[0].map((h) => h.trim())
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])))
}

const norm = (h: string) => h.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
const ALIAS: Record<string, string[]> = {
  telephone: ['phone_number', 'phone', 'telephone', 'tel', 'mobile', 'numero', 'numero_de_telephone', 'numero_de_tel'],
  nom: ['full_name', 'nom_complet', 'nom', 'name', 'contact', 'nom_et_prenom'],
  prenom: ['first_name', 'prenom'], nomfam: ['last_name', 'nom_de_famille'],
  societe: ['company_name', 'company', 'societe', 'entreprise', 'raison_sociale', 'nom_de_l_entreprise'],
  fonction: ['job_title', 'fonction', 'poste'],
  email: ['email', 'e_mail', 'courriel', 'adresse_e_mail'],
  ville: ['city', 'ville', 'commune'],
  campagne: ['campaign_name', 'campagne', 'nom_de_la_campagne'], ensemble: ['adset_name', 'ad_set_name', 'ensemble_de_publicites', 'ensemble_pub'],
  annonce: ['ad_name', 'annonce', 'nom_de_l_annonce'], formulaire: ['form_name', 'formulaire', 'nom_du_formulaire'], plateforme: ['platform', 'plateforme'],
  external: ['id', 'lead_id', 'leadgen_id', 'id_du_lead'], date: ['created_time', 'created_at', 'date', 'date_de_creation', 'date_de_creation_du_lead'],
}
const META_TECH = new Set(['id', 'created_time', 'ad_id', 'ad_name', 'adset_id', 'adset_name', 'campaign_id', 'campaign_name', 'form_id', 'form_name', 'is_organic', 'platform', 'lead_status'])
const NEG = /^(non|no|false|0|n|refus|refuse|pas d'accord)$/i
const isConsentHeader = (h: string) => /consent|consentement|accept|autoris|rgpd|etre_contacte|contacter|appel/.test(h)

export interface MappedLead {
  kind: LeadKind; societe: string | null; contact_nom: string | null; fonction: string | null; telephone: string; email: string | null; ville: string | null
  source: string; campagne: string | null; ensemble_pub: string | null; annonce: string | null; formulaire: string | null; plateforme: string | null
  external_id: string | null; consent_at: string | null; consent_proof: string | null; notes: string | null
}
export type Mapped = { ok: true; lead: MappedLead } | { ok: false; reason: string }

export function mapRow(raw: Record<string, string>, kind: LeadKind, now = new Date()): Mapped {
  const n: Record<string, string> = {}; for (const [k, v] of Object.entries(raw)) n[norm(k)] = v
  const pick = (key: string) => { for (const a of ALIAS[key]) if (n[a]) return n[a]; return '' }
  const tel = pick('telephone').replace(/^p:/i, '').trim() // Meta préfixe parfois « p: »
  if (tel.replace(/\D/g, '').length < 9) return { ok: false, reason: tel ? 'numéro invalide' : 'numéro absent' }
  const nom = pick('nom') || [pick('prenom'), pick('nomfam')].filter(Boolean).join(' ')
  const created = pick('date'); const when = created && !Number.isNaN(Date.parse(created)) ? new Date(created) : now
  const consentKey = Object.keys(n).find((k) => isConsentHeader(k) && !META_TECH.has(k))
  const consented = consentKey ? n[consentKey] !== '' && !NEG.test(n[consentKey]) : false
  const ext = pick('external').replace(/^l:/i, '')
  // champs libres du formulaire (questions personnalisées) → notes
  const known = new Set(Object.values(ALIAS).flat()); const extra = Object.entries(n).filter(([k, v]) => v && !known.has(k) && !META_TECH.has(k) && k !== consentKey).map(([k, v]) => `${k.replace(/_/g, ' ')} : ${v}`)
  const camp = pick('campagne'), form = pick('formulaire')
  const isMeta = !!(camp || form || pick('plateforme') || ext)
  const lead: MappedLead = {
    kind, societe: pick('societe') || null, contact_nom: nom || null, fonction: pick('fonction') || null, telephone: tel, email: pick('email') || null, ville: pick('ville') || null,
    source: isMeta ? 'Meta Ads' : 'Import', campagne: camp || null, ensemble_pub: pick('ensemble') || null, annonce: pick('annonce') || null, formulaire: form || null,
    plateforme: pick('plateforme') || null, external_id: ext || null,
    consent_at: consented ? when.toISOString() : null,
    consent_proof: consented ? `Formulaire${form ? ` Meta « ${form} »` : ''}${camp ? ` — campagne « ${camp} »` : ''}${ext ? ` — lead ${ext}` : ''} — case de consentement cochée le ${when.toLocaleString('fr-FR')}`.slice(0, 900) : null,
    notes: extra.length ? extra.join('\n').slice(0, 3500) : null,
  }
  return { ok: true, lead }
}
