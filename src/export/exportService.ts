import { zipSync } from 'fflate'
import { supabase } from '../supabase'
import { sha256Hex } from '../lib/hash'
import { getFix } from '../lib/geo'
import { clean } from '../documents/amounts'
import { buildAssureurPdf, type ChecklistRow, type ExportDoc } from './assureurPdf'
import { Writer } from '../documents/pdfKit'
import { getSettings, KIND_LABEL, type DocRow } from '../documents/docService'
import { PHASES, PHOTO_STEPS } from '../dossiers/photoSteps'
import type { PhotoRow } from '../dossiers/photoService'
import { EQUIPEMENTS, EQUIP_LABEL, type AuditEntry, type Dossier, type Profile } from '../dossiers/types'

export interface ExportOptions { mode?: 'assureur' | 'calibreur'; note?: string; includeHistory?: boolean }
// Photos utiles au calibrage (même liste que la règle de sécurité côté base : calibreur_photo_ok)
export const CALIBREUR_PHOTOS = ['av_dommage_zoom', 'pe_baie', 'ap_finale', 'av_vin', 'av_camera', 'pe_etiquette', 'ap_pose', 'ap_vin', 'ap_calibrage']
export interface ExportResult { pdf: Blob; zip: Blob; base: string; path: string; sha256: string }
type Progress = (s: string) => void

const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '')
const stamp = (iso: string) => iso.replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-')
const fr = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'medium' }) : '—')

async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i) }
  }))
  return out
}

const CLIENT_PRIVATE_KINDS = new Set(['attestation_client', 'carte_grise_client'])
const CLIENT_PRIVATE_STEPS = new Set(['cl_carte_grise', 'cl_memo_assurance'])

async function download(bucket: string, path: string): Promise<Blob> {
  const { data, error } = await supabase.storage.from(bucket).download(path)
  if (error || !data) throw new Error(`Téléchargement impossible : ${path}`)
  return data
}

// Version réduite pour le PDF (les originaux pleine résolution restent dans le ZIP)
async function jpegScaled(blob: Blob, max = 1400) {
  const bmp = await createImageBitmap(blob)
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height); bmp.close()
  const b = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), 'image/jpeg', 0.8))
  return { bytes: new Uint8Array(await b.arrayBuffer()), w: c.width, h: c.height }
}

// Documents dont le contenu porte des montants : listés dans le ZIP mais jamais annexés au PDF assureur
const AMOUNT_KINDS = ['devis', 'facture']

/** Résumé d'historique envoyé à l'assurance (option « Inclure un résumé de l'historique »), sans aucune trace du cadeau au client.
 *  16/12/2026 : actions « cadeau_* » écartées (attestation, preuves, IBAN, copie jointe ou retirée).
 *  17/12/2026 : écartées aussi les lignes « document » et « document_supprime » (déclencheur ddocs_audit) dont details.type vaut
 *  attestation_avantage : sinon « Document ajouté — attestation_avantage » puis « Document supprimé » apprenaient à l'assureur qu'un
 *  avantage avait existé, même après « Retirer du dossier assurance ». Une copie encore jointe reste dans la liste des documents exportés. */
export function historiquePourAssureur(audit: AuditEntry[]): AuditEntry[] {
  return audit.filter((a) => {
    const action = String(a.action ?? '')
    if (action.startsWith('cadeau_')) return false
    const type = (a.details as { type?: unknown } | null)?.type
    return !((action === 'document' || action === 'document_supprime') && type === 'attestation_avantage')
  })
}

// mode « calibreur » : véhicule, équipements, pare-brise et quelques photos. Jamais de client, d'assurance, de montants, de chronologie ni de documents.
// mode « assureur » (défaut) : dossier lisible et prêt à envoyer, sans montants ni journal complet (résumé d'historique en option).
export async function buildExport(dossierId: string, progress: Progress, opts: ExportOptions = {}): Promise<ExportResult> {
  const cal = opts.mode === 'calibreur'
  progress('Lecture du dossier…')
  const [dq, aq, pq, ddq, prq, cq, st] = await Promise.all([
    supabase.from('dossiers').select('*').eq('id', dossierId).single(),
    !cal && opts.includeHistory ? supabase.from('audit_log').select('*').eq('dossier_id', dossierId).order('created_at') : Promise.resolve({ data: [] as unknown[] }),
    supabase.from('photos').select('*').eq('dossier_id', dossierId).order('device_time'),
    supabase.from('dossier_documents').select('*').eq('dossier_id', dossierId).order('created_at'),
    supabase.from('profiles').select('*'),
    cal ? Promise.resolve({ data: [] as unknown[] }) : supabase.from('checklist_items').select('*').eq('dossier_id', dossierId).order('done_at'),
    getSettings()])
  if (dq.error) throw dq.error
  // 16/12/2026 : l'historique du cadeau (attestation, preuves, IBAN) ne part jamais à l'assurance ; seule une attestation jointe par le bouton y va
  // 17/12/2026 : ni les traces « Document ajouté / supprimé » de la copie jointe (type attestation_avantage) : voir historiquePourAssureur
  const d = dq.data as Dossier, audit = historiquePourAssureur((aq.data ?? []) as AuditEntry[]), photos = ((pq.data ?? []) as PhotoRow[]).filter((p) => !CLIENT_PRIVATE_STEPS.has(p.step_key)).filter((p) => !cal || (CALIBREUR_PHOTOS.includes(p.step_key) && !!p.path_calibreur))
  const docs = cal ? [] : ((ddq.data ?? []) as DocRow[]).filter((x) => !AMOUNT_KINDS.includes(x.kind)), profiles = (prq.data ?? []) as Profile[]
  const checklist = (cq.data ?? []) as ChecklistRow[]
  const who = (id: string | null | undefined) => profiles.find((p) => p.id === id)?.nom ?? '—'
  const base = slug(`${cal ? 'Calibrage' : 'Dossier'}_${d.numero}_${d.plaque ?? 'sans-plaque'}`)

  // Téléchargement + contrôle d'intégrité des originaux
  let n = 0
  const total = photos.length * (cal ? 1 : 2) + docs.length
  const tick = () => progress(`Téléchargement des fichiers ${++n}/${total}…`)
  const files: Record<string, Uint8Array> = {}
  const manifest: string[] = []
  const photoData = await pool(photos, 4, async (p, i) => {
    if (cal) {
      // Calibreur : UNIQUEMENT la variante sans GPS ni EXIF. Jamais l'original ni la version « stamped » (position dans le bandeau).
      const b = await download('photos', p.path_calibreur!); tick()
      const name = `photos/${String(i + 1).padStart(2, '0')}_${slug(p.step_label)}.jpg`
      files[name] = new Uint8Array(await b.arrayBuffer())
      return { p, ok: true, img: await jpegScaled(b), name }
    }
    const orig = await download('photos', p.path_original); tick()
    // version incrustée absente (photo déposée par le client, par exemple) : on prend l'original
    const stamped = await download('photos', p.path_stamped).catch(() => orig); tick()
    const hash = await sha256Hex(orig)
    const name = `photos_originales/${String(i + 1).padStart(2, '0')}_${slug(p.step_label)}_${stamp(p.device_time)}.jpg`
    files[name] = new Uint8Array(await orig.arrayBuffer()); manifest.push(`${p.sha256}  ${name}`)
    let img: Awaited<ReturnType<typeof jpegScaled>> | null = null
    try { img = await jpegScaled(stamped) } catch { img = null }
    return { p, ok: hash === p.sha256, img, name }
  })
  // Avis d’impôt et attestation du client (chiffrées ou déposées avant le chiffrement) restent hors de l'archive : pas destinées à l'assureur
  const docData = await pool(docs.filter((x) => !CLIENT_PRIVATE_KINDS.has(x.kind)), 4, async (x) => {
    const b = await download('dossier-docs', x.path); tick()
    const name = `documents/${slug(KIND_LABEL[x.kind] ?? x.kind)}_${slug(x.label.replace(/^.*— /, ''))}_${x.id.slice(0, 6)}.${x.path.split('.').pop()}`
    files[name] = new Uint8Array(await b.arrayBuffer())
    if (x.sha256) manifest.push(`${x.sha256}  ${name}`)
    return { x, bytes: files[name] }
  })

  progress('Création du PDF récapitulatif…')
  let pdfBytes: Uint8Array
  if (cal) {
    const w = await Writer.create()
    w.header(st.societe, 'Fiche calibrage ADAS', `${d.numero} · Export du ${new Date().toLocaleString('fr-FR')}`)
    const kv = (k: string, v: string | number | null | undefined) => w.para(`${k} : ${v ?? '—'}`, 9.5, 0)
    const sec = (t: string) => { w.y -= 4; w.text(t, { size: 12, bold: true, color: [0.04, 0.16, 0.36] }); w.hr() }
    sec('Véhicule')
    kv('Plaque', d.plaque); kv('VIN', d.vin); kv('Marque / modèle', [d.marque, d.modele, d.finition].filter(Boolean).join(' ')); kv('Année', d.annee)
    kv('Équipements du pare-brise', EQUIPEMENTS.map(([k, l]) => `${l} : ${EQUIP_LABEL[d.equipements?.[k] ?? 'verifier']}`).join(' · '))
    if (opts.note?.trim()) { sec('Message'); w.para(opts.note.trim(), 10) }
    sec('Pare-brise posé'); kv('Référence', d.ref_pare_brise); kv('Calibrage ADAS', 'à réaliser')
    sec(`Photos horodatées (${photos.length})`)
    w.para('Photos prises sur place par le technicien. Les données de localisation sont retirées de cette version.', 8.5)
    for (const ph of PHASES) {
      const group = photoData.filter((x) => (PHOTO_STEPS.find((s) => s.key === x.p.step_key)?.phase ?? 'Documents') === ph)
      if (!group.length) continue
      w.need(190) // le titre de phase reste avec sa première photo
      w.text(ph.toUpperCase(), { size: 10.5, bold: true })
      for (const { p, img } of group) {
        if (!img) continue
        const bw = 200, bh = 150, sc = Math.min(bw / img.w, bh / img.h)
        w.need(bh + 14)
        const e = await w.doc.embedJpg(img.bytes)
        const top = w.y - 2
        w.page.drawImage(e, { x: 48, y: top - img.h * sc, width: img.w * sc, height: img.h * sc })
        const tx = 48 + bw + 14, size = 8.5
        const rows = [[p.step_label, true], [`Prise le : ${fr(p.device_time)}`], [`Plaque : ${p.plaque}`]] as [string, boolean?][]
        let y = top
        for (const [s, b] of rows) { w.page.drawText(clean(s), { x: tx, y: y - size, size, font: b ? w.bold : w.font }); y -= size + 3.5 }
        w.y = top - Math.max(img.h * sc, rows.length * (size + 3.5)) - 8
      }
    }
    w.y -= 6
    w.para('Merci d’indiquer dans l’application si le véhicule est calibré ou non (et de joindre votre rapport si besoin), ou de répondre à l’expéditeur de ce dossier.', 8.5)
    pdfBytes = await w.bytes()
  } else {
    const exDocs: ExportDoc[] = docData.map(({ x }) => ({
      kind: x.kind, label: x.label, categorie: KIND_LABEL[x.kind] ?? x.kind, source: (x as { source?: string | null }).source ?? null, created_at: x.created_at,
      signed: x.signed, signer_name: x.signer_name, signed_at: x.signed_at, numero: x.numero, sha256: x.sha256 }))
    const signedPdfs = docData.filter((q) => q.x.mime === 'application/pdf' && q.x.signed && !AMOUNT_KINDS.includes(q.x.kind)).map((q) => q.bytes)
    pdfBytes = (await buildAssureurPdf({ d, societe: st.societe, exportedAt: new Date(), who, photos: photoData, checklist, docs: exDocs, audit: opts.includeHistory ? audit : undefined, signedPdfs })).bytes
  }
  const pdf = new Blob([pdfBytes as BlobPart], { type: 'application/pdf' })
  files[`${base}.pdf`] = pdfBytes
  if (!cal) files['empreintes.txt'] = new TextEncoder().encode(manifest.join('\n') + '\n')

  progress('Compression du ZIP…')
  const zipBytes = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [`${base}/${k}`, [v, { level: 0 }]])) as never)
  const zip = new Blob([zipBytes as BlobPart], { type: 'application/zip' })
  const sha = await sha256Hex(zip)

  progress('Envoi sécurisé…')
  const fix = await getFix(4000)
  const path = `${dossierId}/${stamp(new Date().toISOString())}-${base}.zip`
  const up = await supabase.storage.from('exports').upload(path, zip, { contentType: 'application/zip', upsert: false })
  if (up.error) throw new Error(/size|large|exceed/i.test(up.error.message)
    ? 'Archive trop volumineuse pour un lien de partage (limite du stockage). Télécharge le ZIP et envoie-le directement.' : up.error.message)
  const ins = await supabase.from('dossier_exports').insert({ kind: cal ? 'calibreur' : 'assureur', dossier_id: dossierId, path, filename: `${base}.zip`, size: zip.size, sha256: sha, lat: fix?.lat ?? null, lng: fix?.lng ?? null, accuracy: fix?.accuracy ?? null })
  if (ins.error) throw ins.error
  return { pdf, zip, base, path, sha256: sha }
}

export async function shareLink(path: string, filename: string, hours: number) {
  const { data, error } = await supabase.storage.from('exports').createSignedUrl(path, hours * 3600, { download: filename })
  if (error || !data) throw error ?? new Error('Lien impossible')
  return { url: data.signedUrl, expires: new Date(Date.now() + hours * 3600_000) }
}

export function saveBlob(b: Blob, name: string) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}
