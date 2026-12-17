import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../lib/auth'
import { dateTimeFR, type Dossier } from '../dossiers/types'
import { checkDocFile, deleteDoc, enregistrerLecture, kindLabel, openDoc, SOURCE_LABEL, uploadReceivedDoc, type DocKind, type DocRow, type DocSource } from './docService'
import { supabase } from '../supabase'
import { eurocodesDe, lectureValide, rerattacher } from '../marge/lecture-documents'
import { qDocRows, qProfiles } from '../offline/queries'
import { useOnline } from '../offline/hooks'
import LectureDocumentBloc from './LectureDocument'

// Derniers documents lus par dossier : en revenant sur l'onglet, la liste est là tout de suite (jamais « Aucun document » le temps de relire)
const LAST = new Map<string, DocRow[]>()
let NAMES: Record<string, string> = {}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
// 10/12/2026 (demande du propriétaire) : deux rubriques claires, plusieurs fichiers chacune, lues par l'IA au clic (l'humain contrôle).
// Les anciens dépôts « Devis » / « Facture » rejoignent la rubrique Réseau Glace.
const RUBRIQUE_RG: DocKind[] = ['devis_reseauglace', 'devis', 'facture']
const RUBRIQUE_FOURNISSEUR: DocKind[] = ['facture_fournisseur']
const FACTU: DocKind[] = [...RUBRIQUE_RG, ...RUBRIQUE_FOURNISSEUR]
const LIB: Partial<Record<DocKind, string>> = { devis: 'Devis', facture: 'Facture', pv_livraison: 'PV de livraison', rapport_calibrage: 'Rapport de calibrage',
  devis_reseauglace: 'Réseau Glace', facture_fournisseur: 'Fournisseur' }
/** Rubriques où une photo (JPEG, PNG, WebP) est acceptée en plus du PDF : un bon de livraison est souvent photographié */
const PHOTO_OK: DocKind[] = ['devis_reseauglace', 'facture_fournisseur']

// Documents du dossier : uniquement ceux REÇUS de RéseauGlass / GlassConnect, déposés ici. Réservé à l'interne (la base le garantit aussi).
export default function DocumentsTab({ dossier, onChange }: { dossier: Dossier; onChange: () => void }) {
  const { isStaff } = useAuth()
  const online = useOnline()
  const [docs, setDocs] = useState<DocRow[] | null>(LAST.get(dossier.id) ?? null)   // null : pas encore lu
  const [names, setNames] = useState<Record<string, string>>(NAMES)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  // 11/12/2026 : Eurocode du vitrage commandé (champ ref_pare_brise) : sert à reconnaître les lignes des factures VSF sans l'IA
  const [euro, setEuro] = useState(dossier.ref_pare_brise ?? ''), [euroMsg, setEuroMsg] = useState('')
  useEffect(() => { setEuro(dossier.ref_pare_brise ?? '') }, [dossier.ref_pare_brise])
  const fileRef = useRef<HTMLInputElement>(null), cible = useRef<{ kind: DocKind; source: DocSource }>({ kind: 'signe_electroniquement', source: 'reseauglass' })

  // Relecture toutes les 4 s : l'état n'est remplacé que si le contenu a changé (pas de nouveau rendu, rien ne clignote)
  const load = useCallback(async () => {
    try { const rows = await qDocRows(dossier.id); LAST.set(dossier.id, rows); setDocs((cur) => (cur && same(cur, rows) ? cur : rows)) }
    catch { setDocs((cur) => cur ?? []) /* hors ligne sans cache : liste vide, mais lue */ }
    try { const n = Object.fromEntries((await qProfiles()).map((p) => [p.id, p.nom ?? '—'])); NAMES = n; setNames((cur) => (same(cur, n) ? cur : n)) } catch { /* noms indisponibles */ }
  }, [dossier.id])
  useEffect(() => {   // en direct : un document déposé par le client apparaît seul (toutes les 4 s, onglet visible)
    void load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 45000)   // 15/12/2026 (latence) : 15 s → 45 s
    return () => clearInterval(t)
  }, [load])
  if (!isStaff) return <p className="muted">Les documents du dossier sont réservés à l’équipe interne.</p>

  // Un ou plusieurs PDF (documents signés reçus de RéseauGlass) : déposés l'un après l'autre
  async function sendFiles(list: FileList | File[], kind: DocKind = cible.current.kind, source: DocSource = cible.current.source) {
    const files = Array.from(list)
    if (!files.length) return
    const notPdf = files.find((f) => (PHOTO_OK.includes(kind) ? !/\.(pdf|jpe?g|png|webp)$/i.test(f.name) : !/\.pdf$/i.test(f.name)))
    if (notPdf) { setMsg(`« ${notPdf.name} » n’est pas un PDF${PHOTO_OK.includes(kind) ? ' ni une photo (JPEG, PNG, WebP)' : ''}.`); return }
    const bad = files.map((f) => checkDocFile(f)).find(Boolean)
    if (bad) { setMsg(bad); return }
    setBusy(true); setMsg('')
    let done = 0
    try {
      for (const file of files) { await uploadReceivedDoc({ dossierId: dossier.id, file, kind, source, name: kind === 'signe_electroniquement' ? file.name.replace(/\.pdf$/i, '') : `${LIB[kind] ?? kindLabel(kind)} · ${file.name.replace(/\.(pdf|jpe?g|png|webp)$/i, '')}` }); done++ }
    } catch (e) { setMsg((e as { message?: string })?.message?.match(/row-level|permission|refus/i) ? 'Dépôt refusé : droits insuffisants ou dossier clôturé.' : `Échec de l’envoi${files.length > 1 ? ` (${done}/${files.length} déposés)` : ''}. Réessaie.`) }
    setBusy(false); await load(); onChange()
  }
  async function remove(d: DocRow) {
    if (!confirm('Supprimer ce document ? Action tracée dans l’historique.')) return
    setMsg('')
    try { await deleteDoc(d); await load(); onChange() } catch { setMsg('Suppression refusée (une facture émise ne se supprime pas).') }
  }

  async function enregistrerEurocode() {
    const v = euro.trim() || null
    setBusy(true); setEuroMsg('')
    const { error } = await supabase.from('dossiers').update({ ref_pare_brise: v }).eq('id', dossier.id)
    if (error) { setEuroMsg('Enregistrement refusé (droits ou dossier clôturé).'); setBusy(false); return }
    // Factures déjà lues : rattachement refait avec le nouvel Eurocode (lignes corrigées à la main inchangées), sans relire avec l'IA
    let refaites = 0
    for (const d of (docs ?? []).filter((x) => RUBRIQUE_FOURNISSEUR.includes(x.kind))) {
      const l = lectureValide(d.lecture_ia)
      if (!l) continue
      const n = rerattacher(l, dossier.plaque, eurocodesDe(v))
      if (n !== l) { try { await enregistrerLecture(d.id, n); refaites++ } catch { /* lecture gardée telle quelle */ } }
    }
    const codes = eurocodesDe(v)
    setEuroMsg(!v ? 'Eurocode retiré.' : !codes.length ? 'Enregistré, mais aucun Eurocode reconnu (forme attendue : 4 chiffres + 2 lettres, ex. 2436AGNMV).'
      : `Enregistré ✓ (${codes.join(', ')})${refaites ? ` · ${refaites} facture${refaites > 1 ? 's' : ''} rattachée${refaites > 1 ? 's' : ''} de nouveau` : ''}.`)
    setBusy(false); await load(); onChange()
  }

  const choisir = (kind: DocKind, source: DocSource) => {
    cible.current = { kind, source }
    if (fileRef.current) fileRef.current.accept = PHOTO_OK.includes(kind) ? 'application/pdf,.pdf,image/jpeg,image/png,image/webp' : 'application/pdf,.pdf'
    fileRef.current?.click()
  }
  const carte = (d: DocRow, lecture = false) => (
    <div key={d.id} className="card doc-card">
      <div className="top"><div><b>{d.label}</b>
        <div className="muted small">{LIB[d.kind] ?? kindLabel(d.kind)}{d.source ? ` · ${SOURCE_LABEL[d.source] ?? d.source}` : ''}{d.enc ? ' · 🔒 chiffré AES-256' : ''}</div>
        <div className="muted small">{dateTimeFR(d.created_at)} · {d.created_by ? names[d.created_by] ?? '—' : '—'}{d.numero ? ` · n° ${d.numero}` : ''}</div></div>
        <button className="btn" onClick={() => openDoc(d)}>Ouvrir</button></div>
      {lecture && <LectureDocumentBloc doc={d} online={online} onSaved={() => void load()} />}
      {!(d.kind === 'facture' && d.numero) && <button className="btn danger small-btn" onClick={() => remove(d)}>Supprimer</button>}
    </div>)
  const liste = docs ?? []
  const docsGen = liste.filter((d) => !FACTU.includes(d.kind) && d.kind !== 'rapport_calibrage')
  const calib = liste.filter((d) => d.kind === 'rapport_calibrage')
  const rg = liste.filter((d) => RUBRIQUE_RG.includes(d.kind)), fournisseur = liste.filter((d) => RUBRIQUE_FOURNISSEUR.includes(d.kind))
  // Dépôt par glisser-déposer dans une rubrique
  const zone = (kind: DocKind, source: DocSource, texte: string) => (
    <button type="button" className="dropzone" disabled={busy || !online} onClick={() => choisir(kind, source)}
      onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (online && !busy) void sendFiles(e.dataTransfer.files, kind, source) }}>
      <b>{busy ? 'Envoi en cours…' : online ? texte : 'Connexion requise pour déposer un document'}</b>
      <span>PDF ou photo · plusieurs fichiers possibles · 20 Mo maximum par fichier</span>
    </button>)
  // 25/11/2026 : trois parties (demande du propriétaire) : les documents, devis / facture / bon de livraison, le calibrage
  return (
    <div className="docs3">
      {msg && <p className="error" role="alert">{msg}</p>}
      <input ref={fileRef} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => { if (e.target.files) void sendFiles(e.target.files); e.target.value = '' }} />

      <section className="bloc">
        <h3>📄 Documents <span className="muted small">devis, facture, attestation sur l’honneur, documents signés…</span></h3>
        <button type="button" className={`dropzone ${over ? 'over' : ''}`} disabled={busy || !online}
          onClick={() => choisir('signe_electroniquement', 'reseauglass')}
          onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); if (online && !busy) void sendFiles(e.dataTransfer.files, 'signe_electroniquement', 'reseauglass') }}>
          <b>{busy ? 'Envoi en cours…' : online ? 'Déposez ici un ou plusieurs PDF' : 'Connexion requise pour déposer un document'}</b>
          <span>ou cliquez pour choisir · 20 Mo maximum par fichier</span>
        </button>
        {!docs && <p className="muted">Chargement…</p>}
        {docs && docsGen.length === 0 && <p className="muted small">Aucun document.</p>}
        {docsGen.map((d) => carte(d))}
        <button type="button" className="btn small" disabled={busy || !online} onClick={() => choisir('pv_livraison', 'autre')}>Déposer un PV de livraison</button>
      </section>

      {/* 10/12/2026 : deux rubriques lues par l'IA (au clic). L'IA lit, l'humain contrôle. */}
      <section className="bloc">
        <h3>🧾 Devis / Facture — Ordre de réparation (Réseau Glace)</h3>
        <p className="muted small">L’IA relève chaque ligne (vitrage, main-d’œuvre, calibrage, kit, franchise…) avec son montant HT et le total HT. Elle lit, vous contrôlez.</p>
        {zone('devis_reseauglace', 'reseauglass', 'Déposez ici le devis, la facture ou l’ordre de réparation')}
        {docs && rg.length === 0 && <p className="muted small">Aucun devis ni facture Réseau Glace.</p>}
        {rg.map((d) => carte(d, true))}
      </section>

      <section className="bloc">
        <h3>📦 Facture / Bon de livraison fournisseur (VSF, Distri Pare-Brise)</h3>
        <p className="muted small">Une facture VSF regroupe souvent plusieurs pare-brise pour des véhicules différents : l’IA rattache chaque ligne à un véhicule
          et la plaque, puis l’Eurocode, sont comparés à ceux du dossier. Sans plaque ni Eurocode correspondant, la ligne est « à vérifier ». Elle lit, vous contrôlez.</p>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', margin: '6px 0' }}>
          <label style={{ flex: '1 1 220px' }}>Eurocode du vitrage commandé <span className="muted small">(plusieurs possibles, séparés par une virgule)</span>
            <input value={euro} placeholder="2436AGNMV" autoCapitalize="characters" spellCheck={false} maxLength={200}
              onChange={(e) => setEuro(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === 'Enter') void enregistrerEurocode() }} /></label>
          <button type="button" className="btn small" disabled={busy || !online || euro.trim() === (dossier.ref_pare_brise ?? '').trim()} onClick={() => void enregistrerEurocode()}>Enregistrer</button>
        </div>
        {euroMsg && <p className="muted small">{euroMsg}</p>}
        {zone('facture_fournisseur', 'autre', 'Déposez ici la facture ou le bon de livraison du fournisseur')}
        {docs && fournisseur.length === 0 && <p className="muted small">Aucune facture fournisseur.</p>}
        {fournisseur.map((d) => carte(d, true))}
      </section>

      <section className="bloc">
        <h3>📐 Calibrage</h3>
        {docs && calib.length === 0 && <p className="muted small">Pas encore de rapport de calibrage. Il arrive ici tout seul quand le calibreur le dépose.</p>}
        {calib.map((d) => carte(d))}
        <button type="button" className="btn small" disabled={busy || !online} onClick={() => choisir('rapport_calibrage', 'autre')}>Déposer un rapport de calibrage</button>
      </section>
    </div>
  )
}
