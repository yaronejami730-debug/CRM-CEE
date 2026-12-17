// Logique pure du webhook Meta Lead Ads (testée sous vitest, exécutée par Deno dans la fonction).
import { mapRow, type Mapped } from './csv.ts'

const enc = new TextEncoder()
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')

/** Signature X-Hub-Signature-256 = sha256=HMAC_SHA256(corps brut, secret de l'application Meta). Comparaison à temps constant. */
export async function verifySignature(raw: string, header: string | null, appSecret: string): Promise<boolean> {
  if (!header || !appSecret || !header.startsWith('sha256=')) return false
  const key = await crypto.subtle.importKey('raw', enc.encode(appSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const expected = hex(await crypto.subtle.sign('HMAC', key, enc.encode(raw)))
  const got = header.slice(7).toLowerCase()
  if (got.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i)
  return diff === 0
}

export interface LeadgenRef { leadgen_id: string; form_id?: string; page_id?: string }
/** Extrait les nouveaux leads annoncés par le webhook (ne contient pas les données personnelles : on les relit via l'API Graph). */
export function parseWebhook(body: unknown): LeadgenRef[] {
  const out: LeadgenRef[] = []
  const b = body as { object?: string; entry?: { changes?: { field?: string; value?: Record<string, unknown> }[] }[] }
  if (b?.object !== 'page') return out
  for (const e of b.entry ?? []) for (const c of e.changes ?? []) {
    if (c.field !== 'leadgen' || !c.value?.leadgen_id) continue
    const id = String(c.value.leadgen_id)
    if (!/^\d{5,30}$/.test(id)) continue // l'identifiant est ensuite placé dans une URL : on n'accepte que des chiffres
    out.push({ leadgen_id: id, form_id: c.value.form_id ? String(c.value.form_id) : undefined, page_id: c.value.page_id ? String(c.value.page_id) : undefined })
  }
  return out
}

export interface GraphLead {
  id: string; created_time?: string; ad_id?: string; ad_name?: string; adset_id?: string; adset_name?: string
  campaign_id?: string; campaign_name?: string; form_id?: string; form_name?: string; platform?: string
  field_data?: { name: string; values?: string[] }[]
}
/** Transforme un lead de l'API Graph en ligne « export Meta » puis réutilise EXACTEMENT les règles d'import CSV (consentement compris). */
export function mapGraphLead(g: GraphLead, kind: 'partenaire' | 'client', formName?: string): Mapped {
  const row: Record<string, string> = {
    id: g.id, created_time: g.created_time ?? '', ad_name: g.ad_name ?? '', adset_name: g.adset_name ?? '', campaign_name: g.campaign_name ?? '',
    form_name: g.form_name ?? formName ?? '', platform: g.platform ?? '',
  }
  for (const f of g.field_data ?? []) if (f?.name) row[f.name] = (f.values ?? []).join(', ')
  return mapRow(row, kind)
}

/** Type de lead selon le formulaire : META_FORM_KINDS = {"123456":"partenaire"} ; par défaut « client ». */
export function kindFor(formId: string | undefined, cfg: string | undefined, fallback: string | undefined): 'partenaire' | 'client' {
  try { const m = JSON.parse(cfg ?? '{}') as Record<string, string>; if (formId && (m[formId] === 'partenaire' || m[formId] === 'client')) return m[formId] as 'partenaire' | 'client' } catch { /* ignore */ }
  return fallback === 'partenaire' ? 'partenaire' : 'client'
}
