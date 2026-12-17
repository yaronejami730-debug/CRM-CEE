// Lecture de la facture envoyée à l'assurance (30/11/2026), pour l'onglet Marge du CRM. Logique pure, testée par vitest.
export const PROMPT = `Tu lis une facture française de remplacement de vitrage automobile (pare-brise), adressée à une assurance (souvent marquée « non acquittée »).
Rends UNIQUEMENT les montants écrits sur la facture, sans rien inventer ni recalculer. Montants en euros, nombres décimaux avec un point. null si absent.
- total_ht : total hors taxes de la facture ; total_tva : montant de la TVA ; total_ttc : total toutes taxes comprises.
- lignes : chaque ligne facturée avec son libellé et son montant HT (null si seul le TTC est écrit), et son type :
  "verre" (pare-brise, vitrage), "main_oeuvre" (pose, main-d'oeuvre, kit, colle, joint, ingrédients), "calibrage" (calibrage / recalibrage caméra ou ADAS), "autre".
- franchise_ttc : montant de la franchise (part restant à la charge de l'assuré) si elle est écrite, sinon null.
- franchise_deduite : true si le total demandé à l'assurance est le total MOINS la franchise (ex. « net à payer par l'assurance »), false si le total inclut tout, null si on ne peut pas savoir.
- net_assurance_ttc : montant TTC demandé à l'assurance s'il est écrit séparément, sinon null.
- numero, date (AAAA-MM-JJ), immatriculation : si écrits, sinon null.`

const num = { type: ['number', 'null'] }
const txt = { type: ['string', 'null'] }
export const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['numero', 'date', 'immatriculation', 'total_ht', 'total_tva', 'total_ttc', 'lignes', 'franchise_ttc', 'franchise_deduite', 'net_assurance_ttc'],
  properties: {
    numero: txt, date: txt, immatriculation: txt, total_ht: num, total_tva: num, total_ttc: num,
    lignes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['libelle', 'type', 'montant_ht'],
      properties: { libelle: { type: 'string' }, type: { type: 'string', enum: ['verre', 'main_oeuvre', 'calibrage', 'autre'] }, montant_ht: num } } },
    franchise_ttc: num, franchise_deduite: { type: ['boolean', 'null'] }, net_assurance_ttc: num,
  },
}

export interface Facture {
  numero: string | null; date: string | null; immatriculation: string | null
  total_ht: number | null; total_tva: number | null; total_ttc: number | null
  lignes: { libelle: string; type: 'verre' | 'main_oeuvre' | 'calibrage' | 'autre'; montant_ht: number | null }[]
  franchise_ttc: number | null; franchise_deduite: boolean | null; net_assurance_ttc: number | null
}

export function requete(model: string, mime: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp', b64: string) {
  const file = mime === 'application/pdf'
    ? { type: 'input_file', filename: 'facture.pdf', file_data: `data:application/pdf;base64,${b64}` }
    : { type: 'input_image', image_url: `data:${mime};base64,${b64}` }
  return { model, store: false, reasoning: { effort: 'low' }, input: [{ role: 'user', content: [{ type: 'input_text', text: PROMPT }, file] }],
    text: { format: { type: 'json_schema', name: 'facture', strict: true, schema: SCHEMA } } }
}

const c2 = (n: number) => Math.round(n * 100) / 100
/** Contrôles « carré » : HT + TVA = TTC, somme des lignes = HT, TVA = 20 % du HT (au centime près, tolérance 2 centimes) */
export function controles(f: Facture): string[] {
  const e: string[] = []
  const ok = (a: number, b: number) => Math.abs(a - b) <= 0.02
  if (f.total_ht == null || f.total_ttc == null) e.push('Total HT ou TTC introuvable sur la facture : à saisir à la main.')
  if (f.total_ht != null && f.total_tva != null && f.total_ttc != null && !ok(f.total_ht + f.total_tva, f.total_ttc))
    e.push(`HT + TVA ≠ TTC : ${c2(f.total_ht)} + ${c2(f.total_tva)} = ${c2(f.total_ht + f.total_tva)}, la facture dit ${c2(f.total_ttc)}.`)
  if (f.total_ht != null && f.total_tva != null && !ok(f.total_ht * 0.2, f.total_tva)) e.push(`La TVA lue (${c2(f.total_tva)}) n'est pas 20 % du HT (${c2(f.total_ht * 0.2)}).`)
  const lignes = f.lignes.filter((l) => l.montant_ht != null)
  if (f.total_ht != null && lignes.length && lignes.length === f.lignes.length) {
    const s = lignes.reduce((t, l) => t + (l.montant_ht ?? 0), 0)
    if (!ok(s, f.total_ht)) e.push(`Les lignes font ${c2(s)} HT, le total HT lu est ${c2(f.total_ht)}.`)
  }
  return e
}

/** Corps de requête : { dossier, mime, b64 } (8 Mo max) */
export function lireCorps(raw: string): { ok: true; dossier: string; mime: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp'; b64: string } | { ok: false } {
  try {
    const o = JSON.parse(raw) as Record<string, unknown>
    const mimes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const
    if (typeof o.dossier !== 'string' || !/^[0-9a-f-]{36}$/i.test(o.dossier)) return { ok: false }
    if (typeof o.mime !== 'string' || !(mimes as readonly string[]).includes(o.mime)) return { ok: false }
    if (typeof o.b64 !== 'string' || !o.b64 || o.b64.length > 11_200_000 || !/^[A-Za-z0-9+/]+=*$/.test(o.b64)) return { ok: false }
    return { ok: true, dossier: o.dossier.toLowerCase(), mime: o.mime as (typeof mimes)[number], b64: o.b64 }
  } catch { return { ok: false } }
}
