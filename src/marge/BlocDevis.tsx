import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { budgetCadeau, declencheDevis, impactMoyenne, type ReglagesCadeau } from './cadeau'
import { mentionAvantageDossier, remiseFranchise } from './pdfDevisEbauche'
import type { LigneDevis, ReglagesDevis } from '../../supabase/functions/devis-optimise/lib'

// Onglet Marge (30/11/2026, module 2) : optimisation du devis Réseau Glace. Le devis d'origine est gardé tel quel ; l'IA (avec recherche web)
// PROPOSE des lignes ; seules les lignes cochées « prestation réellement réalisée » (jamais par défaut) entrent dans le devis optimisé.
// Confiance « élevée » affichée ; « moyenne » repliée dans « À vérifier avant de proposer ». Qui a coché quoi et quand est gardé.
export interface Proposition { type: 'ajout' | 'alignement'; designation: string; quantite: number; prix_ht: number; gain_ht: number; justification: string; condition_a_verifier: string; source: string; confiance: 'élevée' | 'moyenne' }
export interface DevisEtat {
  origine: LigneDevis[] | null; totalHT: number | null; totalTTC: number | null; importeLe?: string
  analyse?: { propositions: Proposition[]; remarques: string; ecartees: number; le: string } | null
  coches: Record<string, { par: string; le: string }>
}
const eur = (n: number) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
const cle = (p: Proposition) => `${p.type}:${p.designation}`
async function b64(f: File) { const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s) }

export default function BlocDevis({ dossierId, gd, gc, etat, onEtat, margeAvantCadeau, franchise, moyennes, franchiseOfferteTTC, rafraichir = 0 }: {
  dossierId: string; gd: ReglagesDevis; gc: ReglagesCadeau; etat: DevisEtat; onEtat: (e: DevisEtat) => void
  margeAvantCadeau: number; franchise: number; moyennes: number[]
  /** 16/12/2026 (propriétaire) : franchise offerte au client (TTC) ; > 0 : ligne « Remise commerciale (franchise offerte) » à reporter */
  franchiseOfferteTTC?: number
  /** 17/12/2026 (relecture, constat 9) : change à chaque attestation générée ou régénérée (onglet Marge) : la mention de l'avantage est relue */
  rafraichir?: number
}) {
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null), [ouvert, setOuvert] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const dec = declencheDevis(gc, margeAvantCadeau - franchise)
  // 16/12/2026 : lignes à reporter sur le devis et la facture : la remise « franchise offerte » (chiffrée) et, si le réglage « cadeaux »
  // « Mentionner l'avantage sur le devis et la facture » est allumé et qu'une attestation existe, la mention de l'avantage (sans montant au total)
  const remise = remiseFranchise(franchiseOfferteTTC)
  const [mention, setMention] = useState<string | null>(null), [copie, setCopie] = useState('')
  // 17/12/2026 (relecture, constat 9) : relue aussi après chaque génération de l'attestation (rafraichir), sinon l'ancienne mention restait copiable
  useEffect(() => {
    let vivant = true
    setMention(null)
    void mentionAvantageDossier(dossierId).then((m) => { if (vivant) setMention(m) })
    return () => { vivant = false }
  }, [dossierId, rafraichir])
  async function copier(quoi: string, texte: string) {
    try { await navigator.clipboard.writeText(texte); setCopie(quoi); setTimeout(() => setCopie((c) => (c === quoi ? '' : c)), 2000) } catch { setCopie('') }
  }

  async function analyser(lignes: LigneDevis[]) {
    setBusy('analyse'); setMsg(null)
    const { data, error } = await supabase.functions.invoke('devis-optimise', { body: { action: 'analyser', dossier: dossierId, lignes, reglages: gd } })
    setBusy('')
    const j = data as { ok?: boolean; message?: string; propositions?: Proposition[]; remarques?: string; ecartees?: number } | null
    if (error || !j?.ok) { setMsg({ ok: false, t: j?.message ?? 'Analyse impossible. Réessayez.' }); return null }
    const a = { propositions: j.propositions ?? [], remarques: j.remarques ?? '', ecartees: j.ecartees ?? 0, le: new Date().toISOString() }
    setMsg({ ok: true, t: a.propositions.length ? `${a.propositions.length} proposition${a.propositions.length > 1 ? 's' : ''} : cochez seulement ce qui est réellement réalisé.` : 'Rien de légitime à ajouter à ce devis.' })
    return a
  }
  async function importer(f: File) {
    const mime = f.type === 'application/pdf' ? f.type : ['image/jpeg', 'image/png', 'image/webp'].includes(f.type) ? f.type : ''
    if (!mime || f.size > 8 * 1024 * 1024) { setMsg({ ok: false, t: 'PDF ou photo, 8 Mo maximum.' }); return }
    setBusy('lire'); setMsg(null)
    const { data, error } = await supabase.functions.invoke('devis-optimise', { body: { action: 'lire', dossier: dossierId, mime, b64: await b64(f) } })
    setBusy('')
    const j = data as { ok?: boolean; message?: string; devis?: { lignes: LigneDevis[]; total_ht: number | null; total_ttc: number | null } } | null
    if (error || !j?.ok || !j.devis) { setMsg({ ok: false, t: j?.message ?? 'Devis illisible.' }); return }
    const e: DevisEtat = { origine: j.devis.lignes, totalHT: j.devis.total_ht, totalTTC: j.devis.total_ttc, importeLe: new Date().toISOString(), analyse: null, coches: {} }
    onEtat(e)
    // analyse automatique si le dossier est sous la cible (marge avant cadeau − cadeau minimum < cible)
    if (dec.analyser) { const a = await analyser(e.origine!); if (a) onEtat({ ...e, analyse: a }) }
  }

  const props = etat.analyse?.propositions ?? []
  const surs = props.filter((p) => p.confiance === 'élevée'), douteux = props.filter((p) => p.confiance !== 'élevée')
  const gain = props.filter((p) => etat.coches[cle(p)]).reduce((s, p) => s + p.gain_ht, 0)
  const moyenne = moyennes.length ? moyennes.slice(0, gc.fenetreMoyenne).reduce((s, x) => s + x, 0) / Math.min(moyennes.length, gc.fenetreMoyenne) : null
  const avant = budgetCadeau(gc, margeAvantCadeau, franchise, moyenne), apres = budgetCadeau(gc, margeAvantCadeau + gain, franchise, moyenne)
  const ligneRemise = remise ? `Remise commerciale (franchise offerte) : –${eur(remise.ttc)} TTC (–${eur(remise.ht)} HT)` : ''
  const netHT = remise && etat.totalHT != null ? Math.round((etat.totalHT + gain - remise.ht) * 100) / 100 : null
  const ligne = (p: Proposition) => {
    const k = cle(p), c = etat.coches[k]
    return (
      <label key={k} className={`dv-prop${c ? ' on' : ''}`}>
        <input type="checkbox" checked={!!c} onChange={async (e) => {
          const { data } = await supabase.auth.getUser()
          const coches = { ...etat.coches }
          if (e.target.checked) coches[k] = { par: data.user?.email ?? 'administrateur', le: new Date().toISOString() }; else delete coches[k]
          onEtat({ ...etat, coches })
        }} />
        <span className="dv-prop-txt"><b>{p.designation}</b> <span className="dv-gain">+ {eur(p.gain_ht)} HT</span>
          <small>{p.justification}</small>
          <small className="dv-cond">À confirmer : {p.condition_a_verifier}</small>
          <small className="muted">Source : {p.source}</small>
          {c && <small className="muted">Coché par {c.par} le {new Date(c.le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</small>}
          <small className="dv-reel">Prestation réellement réalisée</small></span>
      </label>)
  }
  return (
    <div className="dv">
      {dec.alerte && <p className="mg-alerte">⚠ Dossier sous le seuil : marge avant cadeau − cadeau minimum sous {eur(gc.seuilAlerte)}.</p>}
      {!dec.alerte && dec.analyser && <p className="muted small">Dossier sous la cible de {eur(gc.margeCible)} : l’analyse du devis se lance à l’import.</p>}
      <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importer(f) }} />
      <div className="dv-actions">
        <button type="button" className="btn" disabled={!!busy} onClick={() => input.current?.click()}>{busy === 'lire' ? 'Lecture du devis…' : etat.origine ? 'Importer un autre devis' : '📄 Importer le devis RéseauGlass'}</button>
        {etat.origine && <button type="button" className="btn primary" disabled={!!busy} onClick={async () => { const a = await analyser(etat.origine!); if (a) onEtat({ ...etat, analyse: a, coches: {} }) }}>{busy === 'analyse' ? 'Analyse en cours (recherche web)…' : etat.analyse ? 'Relancer l’analyse' : 'Analyser le devis'}</button>}
      </div>
      {etat.origine && <details className="dv-orig"><summary>Devis d’origine ({etat.origine.length} lignes{etat.totalHT != null ? ` · ${eur(etat.totalHT)} HT` : ''}) : jamais modifié</summary>
        <ul>{etat.origine.map((l, i) => <li key={i}>{l.designation}{l.reference ? ` (${l.reference})` : ''} · {l.quantite ?? '—'} × {l.prix_ht != null ? eur(l.prix_ht) : '—'} = {l.total_ht != null ? eur(l.total_ht) : '—'} HT</li>)}</ul></details>}
      {etat.analyse && <>
        {surs.length === 0 && <p className="muted small">Aucune ligne sûre à proposer.</p>}
        {surs.map(ligne)}
        {douteux.length > 0 && <details className="dv-doute" open={ouvert} onToggle={(e) => setOuvert((e.target as HTMLDetailsElement).open)}><summary>À vérifier avant de proposer ({douteux.length})</summary>{douteux.map(ligne)}</details>}
        {etat.analyse.remarques && <p className="muted small">Remarques sur le devis : {etat.analyse.remarques}</p>}
        {etat.analyse.ecartees > 0 && <p className="muted small">{etat.analyse.ecartees} proposition{etat.analyse.ecartees > 1 ? 's' : ''} écartée{etat.analyse.ecartees > 1 ? 's' : ''} par les garde-fous (plafonds, calibrage sans caméra…).</p>}
        <div className="dv-ba">
          <div><span>Total devis HT</span><b>{etat.totalHT != null ? `${eur(etat.totalHT)} → ${eur(etat.totalHT + gain)}` : `+ ${eur(gain)}`}</b></div>
          <div><span>Total devis TTC</span><b>{etat.totalHT != null ? `${eur(etat.totalHT * 1.2)} → ${eur((etat.totalHT + gain) * 1.2)}` : `+ ${eur(gain * 1.2)}`}</b></div>
          <div><span>Marge avant cadeau</span><b>{eur(margeAvantCadeau)} → {eur(margeAvantCadeau + gain)}</b></div>
          <div><span>Cadeau max</span><b>{eur(avant.cadeauMax)} → {eur(apres.cadeauMax)}</b></div>
          <div><span>Marge après cadeau</span><b>{eur(avant.margeReference - avant.cadeauMax)} → {eur(apres.margeReference - apres.cadeauMax)}</b></div>
          <div><span>Moyenne glissante</span><b>{(() => { const a = impactMoyenne(moyennes, gc.fenetreMoyenne, avant.margeReference - avant.cadeauMax), b = impactMoyenne(moyennes, gc.fenetreMoyenne, apres.margeReference - apres.cadeauMax); return `${eur(a.apres)} → ${eur(b.apres)}` })()}</b></div>
        </div>
      </>}
      {(remise || mention) && <>
        <p className="muted small">À reporter sur le devis et la facture Réseau Glace :</p>
        <div className="dv-ba">
          {remise && <div><span>Remise commerciale (franchise offerte)</span><b>–{eur(remise.ttc)} TTC · –{eur(remise.ht)} HT</b>
            <button type="button" className="btn small" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={() => void copier('remise', ligneRemise)}>{copie === 'remise' ? 'Copié ✓' : 'Copier la ligne'}</button></div>}
          {netHT != null && <div><span>Total devis après remise</span><b>{eur(netHT)} HT · {eur(Math.round(netHT * 120) / 100)} TTC</b></div>}
          {mention && <div><span>Mention de l’avantage (sans montant au total)</span><b>{mention}</b>
            <button type="button" className="btn small" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={() => void copier('mention', mention)}>{copie === 'mention' ? 'Copié ✓' : 'Copier la mention'}</button></div>}
        </div>
      </>}
      {msg && <p className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</p>}
    </div>
  )
}
