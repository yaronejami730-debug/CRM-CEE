import { PDFDocument, PDFString, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'
import { clean } from '../documents/amounts'
import { Writer, type Societe } from '../documents/pdfKit'
import { PHOTO_STEPS } from '../dossiers/photoSteps'
import { ACTION_LABEL as ACTION, auditDetails } from '../dossiers/audit'
import type { PhotoRow } from '../dossiers/photoService'
import { EQUIPEMENTS, EQUIP_LABEL, vitrageLabel, type AuditEntry, type Dossier } from '../dossiers/types'

// PDF « dossier assureur » : prêt à envoyer. Jamais de montants ni de franchise. Historique complet : seulement en résumé et sur demande.

export interface ChecklistRow {
  step_key: string; step_label: string; done: boolean; resultat?: 'ok' | 'ko' | 'na' | null; note: string | null
  value?: Record<string, unknown> | null; done_by?: string | null; done_at?: string | null; photo_id?: string | null
}
export interface ExportDoc { kind: string; label: string; categorie: string; source?: string | null; created_at: string; signed: boolean; signer_name: string | null; signed_at: string | null; numero?: string | null; sha256?: string | null }
export interface PhotoItem { p: PhotoRow; ok: boolean; img: { bytes: Uint8Array; w: number; h: number } | null; name: string }

const W = 595, H = 842, M = 48
const NAVY: [number, number, number] = [0.04, 0.16, 0.36]

const fr = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'medium' }) : '—')
const dfr = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString('fr-FR') : '—')

export const mapUrl = (lat: number, lng: number) => `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lng.toFixed(6)}#map=18/${lat.toFixed(6)}/${lng.toFixed(6)}`

export type Section = 'client' | 'avant' | 'pendant' | 'apres' | 'calibrage' | 'documents'
export const SECTION_TITLE: Record<Section, string> = {
  client: 'Photos fournies par le client', avant: 'Photos AVANT', pendant: 'Photos PENDANT', apres: 'Photos APRÈS',
  calibrage: 'Photos du calibrage', documents: 'Documents photographiés',
}
export const SECTIONS: Section[] = ['client', 'avant', 'pendant', 'apres', 'calibrage', 'documents']

/** Section d'une photo : origine client d'abord, puis la phase enregistrée, puis la phase déduite de l'étape. */
export function sectionOf(p: Pick<PhotoRow, 'step_key' | 'origine' | 'phase'>): Section {
  if (p.origine === 'client' || p.phase === 'client' || p.step_key.startsWith('cl_')) return 'client'
  if (p.phase) return p.phase
  const ph = PHOTO_STEPS.find((s) => s.key === p.step_key)?.phase
  return ph === 'Avant' ? 'avant' : ph === 'Pendant' ? 'pendant' : ph === 'Après' ? 'apres' : ph === 'Calibrage' ? 'calibrage' : 'documents'
}

export type CGroup = 'AVANT' | 'PENDANT' | 'APRÈS' | 'AUTRES CONTRÔLES'
/** Rattache un élément de checklist à AVANT / PENDANT / APRÈS d'après sa clé (tolère n'importe quel modèle). */
export function checklistGroup(key: string): CGroup {
  const k = key.toLowerCase()
  if (/^(avant|av)[_\d]/.test(k)) return 'AVANT'
  if (/^(pendant|pe)[_\d]/.test(k)) return 'PENDANT'
  if (/^(apres|après|ap)[_\d]/.test(k)) return 'APRÈS'
  return 'AUTRES CONTRÔLES'
}
export const resultLabel = (r: ChecklistRow): string =>
  r.resultat === 'ok' ? 'OK' : r.resultat === 'ko' ? 'KO' : r.resultat === 'na' ? 'N.A.' : r.done ? 'OK (validé)' : 'Non renseigné'

export const CALIBRAGE_LABEL: Record<string, string> = {
  non_requis: 'Non requis', realise: 'Requis : réalisé', sous_traite: 'Requis : sous-traité', a_planifier: 'Requis : à planifier',
}

/** Attestation de contrôle ultrason : élément de checklist « ultrason » (nom + horodatage), sinon photo de l'écran de mesure. */
export function ultrasonAttestation(rows: ChecklistRow[], photos: Pick<PhotoRow, 'step_key' | 'step_label' | 'device_time'>[], who: (id: string | null | undefined) => string) {
  const it = rows.find((r) => /ultrason/i.test(r.step_key) && (r.done || r.resultat))
  if (it) {
    const v = it.value ?? {}
    const nom = typeof v.nom === 'string' && v.nom ? v.nom : who(it.done_by)
    // L'heure du serveur fait foi (ajoutée par un déclencheur) ; l'heure de l'appareil n'est qu'un repli pour les anciennes données.
    const when = (typeof v.horodatage_serveur === 'string' && v.horodatage_serveur) || (typeof v.horodatage === 'string' && v.horodatage) || it.done_at || null
    return { conforme: it.resultat !== 'ko', texte: it.resultat === 'ko' ? 'Contrôle ultrason NON conforme' : 'Contrôle ultrason conforme', nom, when, note: it.note }
  }
  const ph = photos.find((p) => /ultrason/i.test(p.step_key) || /ultrason/i.test(p.step_label))
  if (ph) return { conforme: true, texte: 'Contrôle ultrason : photo de l’écran de mesure', nom: null, when: ph.device_time, note: null }
  return null
}

function wrap(font: PDFFont, text: string, size: number, width: number, maxLines = 99): string[] {
  const out: string[] = []
  for (const block of clean(text).split('\n')) {
    let cur = ''
    for (const word of block.split(' ')) {
      let w = word
      // mot plus long qu'une ligne (empreinte, user-agent) : coupé
      while (font.widthOfTextAtSize(w, size) > width) {
        let n = w.length
        while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n--
        if (cur) { out.push(cur); cur = '' }
        out.push(w.slice(0, n)); w = w.slice(n)
      }
      const t = cur ? `${cur} ${w}` : w
      if (font.widthOfTextAtSize(t, size) > width) { out.push(cur); cur = w } else cur = t
    }
    out.push(cur)
  }
  if (out.length > maxLines) { const cut = out.slice(0, maxLines); cut[maxLines - 1] = cut[maxLines - 1].replace(/.{0,2}$/, '…'); return cut }
  return out
}

function addLink(w: Writer, page: PDFPage, x: number, y: number, width: number, height: number, url: string) {
  const ctx = w.doc.context
  const ref = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x, y, x + width, y + height], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) } }))
  page.node.addAnnot(ref)
}

export interface AssureurInput {
  d: Dossier; societe: Societe; exportedAt: Date
  who: (id: string | null | undefined) => string
  photos: PhotoItem[]; checklist: ChecklistRow[]; docs: ExportDoc[]
  audit?: AuditEntry[]
  signedPdfs?: Uint8Array[]
}

export async function buildAssureurPdf(inp: AssureurInput): Promise<{ bytes: Uint8Array; pages: number }> {
  const { d } = inp
  const w = await Writer.create()
  w.header(inp.societe, 'Dossier de remplacement de pare-brise', `Dossier ${d.numero} · Exporté le ${inp.exportedAt.toLocaleString('fr-FR')}`)
  const sec = (t: string) => { w.need(60); w.y -= 4; w.text(t, { size: 12, bold: true, color: NAVY }); w.hr() }
  const kv = (k: string, v: string | number | null | undefined) => w.para(`${k} : ${v === null || v === undefined || v === '' ? '—' : v}`, 9.5, 0)

  const client = [d.client_prenom, d.client_nom].filter(Boolean).join(' ')
  w.facts([['N° de dossier', d.numero], ['Date d’export', inp.exportedAt.toLocaleDateString('fr-FR')], ['Immatriculation', d.plaque || '—'], ['VIN', d.vin || '—'],
    ['Assureur', d.assureur || '—'], ['N° de contrat', d.n_contrat || '—']])

  sec('Client')
  kv('Nom', client); kv('Téléphone', d.client_telephone); kv('Email', d.client_email); kv('Adresse d’intervention', d.client_adresse)

  sec('Véhicule')
  kv('Immatriculation', d.plaque); kv('VIN', d.vin); kv('Marque / modèle', [d.marque, d.modele, d.finition].filter(Boolean).join(' ')); kv('Année', d.annee)
  kv('Vitrage endommagé', vitrageLabel(d.vitrage))
  kv('Équipements du pare-brise', EQUIPEMENTS.map(([k, l]) => `${l} : ${EQUIP_LABEL[d.equipements?.[k] ?? 'verifier']}`).join(' · '))
  kv('Référence du pare-brise posé', d.ref_pare_brise)

  sec('Sinistre')
  kv('Assureur', d.assureur); kv('N° de contrat', d.n_contrat); kv('N° de sinistre', d.n_sinistre)
  kv('Date du sinistre', dfr(d.date_sinistre)); kv('Date de déclaration', dfr(d.date_declaration))
  w.y -= 4; w.text('Contexte du sinistre', { size: 9.5, bold: true })
  w.para(d.contexte_sinistre?.trim() || 'Non renseigné.', 9.5, 2)

  sec('Intervention')
  kv('Date / créneau', `${dfr(d.date_intervention)}${d.heure_intervention ? ` à ${d.heure_intervention.slice(0, 5)}` : ''} ${d.creneau ?? ''}`.trim())
  kv('Technicien', inp.who(d.technicien_id))

  // ---- Checklist ----
  sec('Résultats de la checklist')
  if (!inp.checklist.length) w.para('Aucun résultat de checklist enregistré.', 9)
  const groups = new Map<CGroup, ChecklistRow[]>()
  for (const r of [...inp.checklist].sort((a, b) => (a.done_at ?? '').localeCompare(b.done_at ?? ''))) {
    const g = checklistGroup(r.step_key); groups.set(g, [...(groups.get(g) ?? []), r])
  }
  const photoIdx = new Map(inp.photos.map((x, i) => [x.p.id, i + 1]))
  for (const g of ['AVANT', 'PENDANT', 'APRÈS', 'AUTRES CONTRÔLES'] as CGroup[]) {
    const rows = groups.get(g); if (!rows?.length) continue
    w.need(40); w.text(g, { size: 10, bold: true })
    for (const r of rows) {
      const ref = r.photo_id && photoIdx.has(r.photo_id) ? ` · photo n°${photoIdx.get(r.photo_id)}` : ''
      w.para(`[${resultLabel(r)}] ${r.step_label}${ref}${r.note?.trim() ? ` — ${r.note.trim()}` : ''}`, 8.5, 1, 11, 6)
    }
    w.y -= 4
  }

  sec('Contrôle ultrason')
  const us = ultrasonAttestation(inp.checklist, inp.photos.map((x) => x.p), inp.who)
  if (!us) w.para('Aucune attestation ni photo de contrôle ultrason enregistrée.', 9)
  else {
    w.para(us.texte, 9.5, 0)
    if (us.nom) kv('Attesté par', us.nom)
    kv('Horodatage', fr(us.when)); if (us.note?.trim()) kv('Commentaire', us.note.trim())
  }

  sec('Calibrage ADAS')
  const cs = d.calibrage_statut ? CALIBRAGE_LABEL[d.calibrage_statut] ?? d.calibrage_statut : null
  kv('Statut', cs ?? (d.calibrage_requis ? 'Requis' : 'Non précisé'))
  if (d.calibration_status) kv('Réponse du calibreur', `${d.calibration_status === 'calibre' ? 'calibré' : 'non calibré'}${d.calibration_conforme ? ', conforme aux préconisations du constructeur' : ''}${d.calibration_note ? ` — ${d.calibration_note}` : ''}`)

  // ---- Documents (aucun montant) ----
  if (inp.docs.length) {
    sec(`Documents du dossier (${inp.docs.length})`)
    for (const x of inp.docs) {
      w.para(`${x.categorie} — ${x.label}${x.numero ? ` (n° ${x.numero})` : ''} · ${fr(x.created_at)}${x.source ? ` · source : ${x.source}` : ''}${x.signed ? ` · signé par ${x.signer_name ?? '—'} le ${fr(x.signed_at)}` : ''}`, 8.5, 1, 11, 6)
    }
  }

  // ---- Historique (option) ----
  if (inp.audit?.length) {
    sec('Résumé de l’historique')
    for (const a of inp.audit.slice(-80)) {
      const det = auditDetails(a)
      w.para(`${fr(a.created_at)} · ${inp.who(a.user_id)} · ${ACTION[a.action] ?? a.action}${det ? ` — ${det}` : ''}`, 8, 1, 10, 6)
    }
  }

  // ---- Photos : 4 par page (2 × 2), chacune avec ses métadonnées de preuve ----
  const total = inp.photos.length
  w.need(60); w.y -= 4; w.text(`Photos horodatées (${total})`, { size: 12, bold: true, color: NAVY }); w.hr()
  w.para('Chaque photo est prise avec l’appareil photo de l’application (les photos « client » sont déposées depuis le lien sécurisé et ne constituent pas une preuve de position). L’empreinte SHA-256 porte sur le fichier original, conservé intact dans l’archive ZIP (fichier « empreintes.txt » : sha256sum -c empreintes.txt). Les documents signés sont joints à la suite de ce PDF.', 8.5)
  let n = 0
  for (const s of SECTIONS) {
    const list = inp.photos.filter((x) => sectionOf(x.p) === s).sort((a, b) => a.p.device_time.localeCompare(b.p.device_time))
    if (!list.length) continue
    for (let i = 0; i < list.length; i += 4) {
      w.page = w.doc.addPage([W, H]); w.y = H - M
      w.text(`${SECTION_TITLE[s]}${list.length > 4 ? ` (${i / 4 + 1}/${Math.ceil(list.length / 4)})` : ''}`, { size: 12, bold: true, color: NAVY }); w.hr()
      const top0 = w.y, gap = 14, cw = (W - 2 * M - gap) / 2, ch = (top0 - M - 40 - gap) / 2
      for (let j = 0; j < Math.min(4, list.length - i); j++) {
        const x = M + (j % 2) * (cw + gap), top = top0 - Math.floor(j / 2) * (ch + gap)
        await drawPhotoCell(w, inp, list[i + j], ++n, x, top, cw, ch)
      }
    }
  }

  // Documents signés (hors devis / facture : montants)
  for (const src of inp.signedPdfs ?? []) {
    try { const sdoc = await PDFDocument.load(src); (await w.doc.copyPages(sdoc, sdoc.getPageIndices())).forEach((pg) => w.doc.addPage(pg)) }
    catch { w.para('(Un document signé n’a pas pu être joint : voir le dossier documents du ZIP)', 8) }
  }
  const pages = w.doc.getPageCount()
  return { bytes: await w.bytes(), pages }
}

async function drawPhotoCell(w: Writer, inp: AssureurInput, it: PhotoItem, num: number, x: number, top: number, cw: number, ch: number) {
  const { p } = it, page = w.page, size = 7.2, lead = 9.2
  const client = sectionOf(p) === 'client'
  const ih = Math.min(170, ch * 0.5)
  if (it.img) {
    let e: PDFImage | null = null
    try { e = await w.doc.embedJpg(it.img.bytes) } catch { e = null }
    if (e) { const sc = Math.min(cw / it.img.w, ih / it.img.h); page.drawImage(e, { x, y: top - it.img.h * sc, width: it.img.w * sc, height: it.img.h * sc }) }
  } else page.drawText('(image indisponible)', { x, y: top - 12, size: 8, font: w.font })

  const lines: { t: string; b?: boolean; link?: string }[] = [{ t: `${num}. ${p.step_label}`, b: true }]
  if (client) lines.push({ t: 'Fournie par le client (lien sécurisé)', b: true })
  lines.push({ t: `Heure appareil : ${fr(p.device_time)}` }, { t: `Heure serveur : ${fr(p.server_time)}` })
  if (p.lat != null && p.lng != null && !p.gps_indisponible) {
    lines.push({ t: `GPS : ${p.lat.toFixed(5)}, ${p.lng.toFixed(5)} (±${Math.round(p.accuracy ?? 0)} m)` })
    lines.push({ t: 'Voir sur la carte (OpenStreetMap)', link: mapUrl(p.lat, p.lng) })
  } else lines.push({ t: 'GPS non disponible' })
  lines.push({ t: client ? 'Déposée par : le client' : `Technicien : ${inp.who(p.user_id)}` })
  lines.push({ t: `Navigateur : ${p.user_agent?.trim() || 'non enregistré'}` })
  lines.push({ t: 'SHA-256 (original) :' }, { t: p.sha256.slice(0, 32) }, { t: p.sha256.slice(32) })
  lines.push({ t: it.ok ? 'Empreinte vérifiée à l’export : conforme' : 'ATTENTION : empreinte différente du fichier stocké', b: !it.ok })

  let y = top - ih - 8
  for (const ln of lines) {
    const font = ln.b ? w.bold : w.font
    for (const row of wrap(font, ln.t, size, cw, ln.t.startsWith('Navigateur') ? 3 : 4)) {
      if (y - lead < top - ch) return
      page.drawText(row, { x, y: y - size, size, font })
      if (ln.link) {
        const tw = font.widthOfTextAtSize(row, size)
        page.drawLine({ start: { x, y: y - size - 1 }, end: { x: x + tw, y: y - size - 1 }, thickness: 0.4 })
        addLink(w, page, x, y - size - 1, tw, size + 2, ln.link)
      }
      y -= lead
    }
  }
}
