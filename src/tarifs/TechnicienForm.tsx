import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import AdresseInput from '../rdv/AdresseInput'
import { rechercherSocietes, siretValide, type Societe } from '../lib/siret'
import { DEPS_IDF, PARTENAIRE_DEFAUT, type Partenaire, type ReglagesTechnicien, type TarifReglages } from './grille'
import { CARBURANTS, prixCarburantsIdf, type Carburant, type PrixCarburants } from './carburant'

export interface ContactLite { type?: string; id: string; nom: string; prenom: string; entreprise: string | null; telephone: string | null; email: string | null; /** jeton du lien d'apporteur d'affaires (/apporteur/<jeton>), créé à la demande */ apporteur_token?: string | null }
export type TypePersonne = 'Technicien' | 'Partenaire technicien' | 'Calibreur'
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/

// UN SEUL écran pour un technicien, à la création comme à la modification (« Modifier les paramètres ») : identité, société (SIRET → tout se remplit),
// point de départ, rémunération (interne : prix payé par pose ; partenaire : prix minimum / maximum), commission client ramené, carburant,
// plage horaire, zones desservies. Tout est enregistré d'un coup. Plus de compte e-mail / mot de passe (25/11/2026) : à la création, un technicien
// reçoit par SMS le lien de son app et son code d'accès (fonction « technicien », action crm_lien).
// Les paramètres fins du moteur (interventions/jour, consommation, hauteur, circulation, montée du prix, durées, jours) gardent leurs valeurs
// par défaut ou celles déjà enregistrées : ils ne sont plus demandés.

// Kbis : photo réduite (2000 px, JPEG) ou PDF tel quel, envoyé en base64 à la fonction kbis-extract (lu par l'IA, jamais conservé)
async function fichierPourIA(file: File): Promise<{ mime: string; data: string }> {
  const b64 = (buf: ArrayBuffer) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s) }
  if (file.type === 'application/pdf') return { mime: 'application/pdf', data: b64(await file.arrayBuffer()) }
  const img = await createImageBitmap(file)
  const r = Math.min(1, 2000 / Math.max(img.width, img.height))
  const c = document.createElement('canvas'); c.width = Math.round(img.width * r); c.height = Math.round(img.height * r)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  const blob = await new Promise<Blob>((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error('image'))), 'image/jpeg', 0.85))
  return { mime: 'image/jpeg', data: b64(await blob.arrayBuffer()) }
}
const hhmmDe = (m: unknown) => (typeof m === 'number' ? `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` : '')
const minutes = (s: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s); return m ? Number(m[1]) * 60 + Number(m[2]) : null }
const num = (s: string) => Number(s.replace(',', '.'))

export default function TechnicienForm({ contact, partenaire, reglages, onClose, onDone }: {
  /** fiche existante : modification ; absent : création */ contact?: ContactLite; partenaire?: Partenaire | null; reglages: TarifReglages
  onClose: () => void; onDone: (message: { ok: boolean; texte: string }, partenaire?: Partenaire) => void
}) {
  const edition = !!contact
  const [type, setType] = useState<TypePersonne>((contact?.type as TypePersonne | undefined) && ['Technicien', 'Partenaire technicien', 'Calibreur'].includes(contact!.type!) ? (contact!.type as TypePersonne) : 'Technicien')
  const t0 = partenaire?.reglages?.tarifs ?? {}, p0 = (partenaire?.reglages?.planning ?? {}) as Record<string, unknown>
  const [f, setF] = useState({
    prenom: contact?.prenom ?? '', nom: contact?.nom ?? '', email: contact?.email ?? '', telephone: contact?.telephone ?? '',
    entreprise: partenaire?.raison_sociale ?? contact?.entreprise ?? '',
    prix: partenaire ? String(partenaire.prix_min) : '',   // technicien interne : un seul prix (min = max)
    prix_min: String(partenaire?.prix_min ?? PARTENAIRE_DEFAUT.prix_min), prix_max: String(partenaire?.prix_max ?? PARTENAIRE_DEFAUT.prix_max),
    com_client: partenaire?.reglages?.commission?.client_ramene != null ? String(partenaire.reglages.commission.client_ramene) : '',
    adresse_depart: partenaire?.adresse_depart ?? '', depart_lat: (partenaire?.depart_lat ?? null) as number | null, depart_lon: (partenaire?.depart_lon ?? null) as number | null,
    carburant: (t0.carburant as string | undefined) ?? '', prixLitre: t0.gazole != null ? String(t0.gazole).replace('.', ',') : '', debut: hhmmDe(p0.debutJour), fin: hhmmDe(p0.finJour),
  })
  const [siret, setSiret] = useState(partenaire?.siret ?? '')
  const [exclus, setExclus] = useState<string[]>(partenaire?.deps_exclus ?? [])
  const [propositions, setPropositions] = useState<Societe[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [kbis, setKbis] = useState<{ etat: 'lecture' | 'ok' | 'erreur'; texte: string } | null>(null)
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setF((o) => ({ ...o, [k]: e.target.value })); if (k === 'entreprise') setSiret('') }
  const avecParams = type !== 'Calibreur'
  const interne = type === 'Technicien'
  const avecSociete = type === 'Partenaire technicien'
  // Carburant : seulement pour un partenaire (il roule à ses frais, le prix en tient compte) ; un technicien interne n'en a pas besoin
  const [prixCarb, setPrixCarb] = useState<PrixCarburants | null>(null)
  useEffect(() => { if (avecSociete) prixCarburantsIdf().then(setPrixCarb).catch(() => setPrixCarb(null)) }, [avecSociete])
  const prixDuJour = () => { const k = (f.carburant || reglages.carburant) as Carburant; const v = prixCarb?.prix[k]; if (v != null) setF((o) => ({ ...o, prixLitre: v.toFixed(2).replace('.', ',') })) }

  async function lireKbis(file: File | undefined) {
    if (!file) return
    if (file.size > 15_000_000) return setKbis({ etat: 'erreur', texte: 'Fichier trop lourd (15 Mo au plus).' })
    setKbis({ etat: 'lecture', texte: 'Lecture du Kbis…' })
    try {
      const body = await fichierPourIA(file)
      const { data, error } = await supabase.functions.invoke('kbis-extract', { body })
      const r = data as { ok?: boolean; message?: string; error?: string; kbis?: { raison_sociale: string | null; siret: string | null; dirigeant_prenom: string | null; dirigeant_nom: string | null } } | null
      if (error || !r?.ok || !r.kbis) return setKbis({ etat: 'erreur', texte: r?.message ?? r?.error ?? 'Lecture impossible. Remplis les champs à la main.' })
      const k = r.kbis
      setF((o) => ({ ...o, prenom: o.prenom || k.dirigeant_prenom || '', nom: o.nom || k.dirigeant_nom || '', entreprise: k.raison_sociale || o.entreprise }))
      if (k.siret && siretValide(k.siret)) setSiret(k.siret)
      setPropositions([])
      const lus = [k.raison_sociale && 'société', k.siret && 'SIRET', (k.dirigeant_prenom || k.dirigeant_nom) && 'dirigeant'].filter(Boolean)
      setKbis({ etat: 'ok', texte: lus.length ? `✓ Kbis lu : ${lus.join(', ')} rempli${lus.length > 1 ? 's' : ''}. Vérifie, puis ajoute l’e-mail et le téléphone.` : 'Kbis lu, mais rien d’exploitable. Remplis les champs à la main.' })
    } catch { setKbis({ etat: 'erreur', texte: 'Lecture impossible. Remplis les champs à la main.' }) }
  }

  useEffect(() => {   // autocomplétion de la société (nom ou SIRET) : choisir une proposition remplit le nom et le SIRET
    const q = f.entreprise.trim()
    if (!avecSociete || q.length < 3 || siret) { setPropositions([]); return }
    const ac = new AbortController()
    const t = setTimeout(() => { rechercherSocietes(q, ac.signal).then(setPropositions).catch(() => undefined) }, 350)
    return () => { clearTimeout(t); ac.abort() }
  }, [f.entreprise, avecSociete, siret])

  // Réglages propres à ce technicien : on ne touche qu'au carburant et à la plage horaire, le reste (déjà enregistré) est conservé tel quel
  function construireReglages(): ReglagesTechnicien {
    const old = partenaire?.reglages ?? {}
    const tarifs: Record<string, unknown> = { ...(old.tarifs ?? {}) }
    if (avecSociete && f.carburant) tarifs.carburant = f.carburant; else delete tarifs.carburant
    if (avecSociete && f.prixLitre.trim() && Number.isFinite(num(f.prixLitre)) && num(f.prixLitre) > 0) tarifs.gazole = num(f.prixLitre); else delete tarifs.gazole
    const planning: Record<string, unknown> = { ...((old.planning ?? {}) as Record<string, unknown>) }
    const d = minutes(f.debut), fi = minutes(f.fin)
    if (d != null) planning.debutJour = d; else delete planning.debutJour
    if (fi != null) planning.finJour = fi; else delete planning.finJour
    const commission: Record<string, number> = {}
    if (f.com_client.trim() && Number.isFinite(num(f.com_client))) commission.client_ramene = num(f.com_client)
    return { ...(Object.keys(tarifs).length ? { tarifs: tarifs as ReglagesTechnicien['tarifs'] } : {}), ...(Object.keys(planning).length ? { planning } : {}), ...(Object.keys(commission).length ? { commission } : {}) }
  }

  async function enregistrer(e: React.FormEvent) {
    e.preventDefault(); setErr('')
    const email = f.email.trim()
    if (!f.prenom.trim() || !f.nom.trim()) return setErr('Prénom et nom obligatoires.')
    if (email && !EMAIL.test(email)) return setErr('Adresse e-mail invalide.')
    if (!edition && type !== 'Calibreur' && f.telephone.replace(/\D/g, '').length < 9) return setErr('Indique son portable : il reçoit son lien et son code par SMS.')
    if (!edition && type === 'Calibreur' && !email && f.telephone.replace(/\D/g, '').length < 9) return setErr('Indique l’e-mail de l’entreprise (et/ou un portable) : elle y reçoit son lien et les véhicules à calibrer.')
    const siretNet = siret.replace(/\s/g, '')
    if (siretNet && !siretValide(siretNet)) return setErr('SIRET invalide (14 chiffres).')
    if (avecSociete && !f.entreprise.trim()) return setErr('Indique le nom de la société (ou son SIRET).')
    const comClient = f.com_client.trim() ? num(f.com_client) : null
    if (comClient != null && (!Number.isFinite(comClient) || comClient < 0)) return setErr('Commission client ramené invalide (montant en €).')
    let prixMin = 0, prixMax = 0
    if (interne) { const p = num(f.prix); if (!f.prix.trim() || !Number.isFinite(p) || p <= 0) return setErr('Indique le prix payé par pose (en €).'); prixMin = prixMax = p }
    if (avecSociete) {
      prixMin = num(f.prix_min); prixMax = num(f.prix_max)
      if (![prixMin, prixMax].every(Number.isFinite) || prixMin < 0) return setErr('Prix minimum et maximum : montants en €.')
      if (prixMax < prixMin) return setErr('Le prix maximum doit être au moins égal au prix minimum.')
    }
    if ((f.debut && minutes(f.debut) == null) || (f.fin && minutes(f.fin) == null)) return setErr('Plage horaire invalide.')
    if (f.debut && f.fin && minutes(f.fin)! <= minutes(f.debut)!) return setErr('La fin de journée doit être après le début.')
    setBusy(true)
    const clean = (v: string) => (v.trim() ? v.trim() : null)
    const identite = { prenom: f.prenom.trim(), nom: f.nom.trim(), email: clean(f.email), telephone: clean(f.telephone), entreprise: avecSociete ? clean(f.entreprise) : null }
    let id = contact?.id ?? ''
    if (edition) {
      const up = await supabase.from('contacts').update(identite).eq('id', id)
      if (up.error) { setBusy(false); return setErr('Enregistrement impossible. Réessaie.') }
    } else {
      const ins = await supabase.from('contacts').insert({ type, statut: 'Actif', ...identite, whatsapp: null, site_web: null, ville: null, notes: null }).select('id').single()
      if (ins.error || !ins.data) { setBusy(false); return setErr('Enregistrement impossible. Réessaie.') }
      id = ins.data.id as string
    }
    let texte = edition ? `✓ Paramètres de ${f.prenom} ${f.nom} enregistrés.` : `✓ ${f.prenom} ${f.nom} créé.`, ok = true, p: Partenaire | undefined
    if (avecParams) {
      const row = { contact_id: id, siret: siretNet || null, raison_sociale: avecSociete ? clean(f.entreprise) : null,
        adresse_depart: f.adresse_depart.trim() || null, depart_lat: f.depart_lat, depart_lon: f.depart_lon,
        prix_min: prixMin, prix_max: prixMax, deps_exclus: avecSociete ? exclus : (partenaire?.deps_exclus ?? []), reglages: construireReglages() }
      const pr = await supabase.from('partenaires_tarif').upsert(row, { onConflict: 'contact_id' }).select('*').single()
      if (pr.error || !pr.data) { texte = `${edition ? 'Coordonnées enregistrées' : 'Fiche créée'}, mais pas les paramètres : ${(pr.error?.message ?? 'réessaie').replace(/^.*?: /, '')}`; ok = false }
      else p = pr.data as Partenaire
    }
    if (!edition && ok) {   // son lien et son code partent tout de suite (technicien ou calibreur)
      try {
        const { appelerTech } = await import('../tech/TechCrm')
        const r = await appelerTech<{ sms: boolean; email: boolean; code: string }>({ action: 'crm_lien', contact: id })
        texte = `✓ ${f.prenom} ${f.nom} créé. ${r.sms ? 'Lien et code envoyés par SMS' : r.email ? 'Lien et code envoyés par e-mail (SMS impossible : vérifiez le numéro)' : 'Lien créé, mais rien n’a pu partir : ouvrez sa fiche et renvoyez-le'}${r.sms && r.email ? ' (et par e-mail)' : ''}.`
        ok = r.sms || r.email
      } catch (e) { texte = `Fiche créée, mais le lien n’est pas parti (${(e as Error).message}) : ouvrez sa fiche et renvoyez-le.`; ok = false }
    }
    setBusy(false); onDone({ ok, texte }, p)
  }

  const carbGeneral = CARBURANTS.find((c) => c.key === reglages.carburant)?.label ?? ''
  return (
    <div className="overlay" onClick={onClose}>
      <form className="sheet dform" onClick={(e) => e.stopPropagation()} onSubmit={enregistrer}>
        <button type="button" className="close" onClick={onClose} aria-label="Fermer">✕</button>
        <h2>{edition ? 'Modifier les paramètres' : 'Ajouter un technicien'}</h2>
        {edition ? <p className="muted small" style={{ margin: 0 }}>{type === 'Technicien' ? 'Technicien interne' : type}</p> : (
          <label>Type
            <select value={type} onChange={(e) => setType(e.target.value as TypePersonne)}>
              <option value="Technicien">Technicien interne</option><option>Partenaire technicien</option><option>Calibreur</option></select>
          </label>)}

        {avecSociete && !edition && <div className="kbis-drop" style={{ border: '1px dashed var(--line)', borderRadius: 10, padding: 12, display: 'grid', gap: 6 }}>
          <label style={{ margin: 0 }}><b>Déposer le Kbis</b> <small>(photo ou PDF) : société, SIRET et dirigeant se remplissent tout seuls</small>
            <input type="file" accept="image/*,application/pdf" disabled={kbis?.etat === 'lecture'} onChange={(e) => { void lireKbis(e.target.files?.[0]); e.target.value = '' }} /></label>
          {kbis && <small role="status" style={{ color: kbis.etat === 'erreur' ? 'var(--red)' : kbis.etat === 'ok' ? 'var(--green, #186B3D)' : 'var(--muted)' }}>{kbis.texte}</small>}
        </div>}
        {avecSociete && <label>Société * <small>(nom ou SIRET : se complète toute seule)</small>
          <input value={f.entreprise} autoComplete="off" onChange={set('entreprise')} />
          {propositions.length > 0 && <ul style={{ listStyle: 'none', margin: '4px 0 0', padding: 0, border: '1px solid var(--line)', borderRadius: 8, background: '#fff' }}>
            {propositions.map((p) => <li key={p.siret}><button type="button" className="btn" style={{ width: '100%', textAlign: 'left', border: 0 }} onClick={() => { setSiret(p.siret); setPropositions([]); setF((o) => ({ ...o, entreprise: p.societe, adresse_depart: o.adresse_depart || `${p.code_postal} ${p.ville}` })) }}><b>{p.societe}</b><br /><small>SIRET {p.siret} · {p.code_postal} {p.ville}</small></button></li>)}
          </ul>}
          {siret && <small>SIRET {siret}</small>}
        </label>}

        <div className="row2">
          <label>Prénom *<input required value={f.prenom} onChange={set('prenom')} /></label>
          <label>Nom *<input required value={f.nom} onChange={set('nom')} /></label>
        </div>
        <div className="row2">
          <label>E-mail<input type="email" value={f.email} onChange={set('email')} /></label>
          <label>Portable {type !== 'Calibreur' ? '*' : ''}<input type="tel" inputMode="tel" value={f.telephone} onChange={set('telephone')} /></label>
        </div>

        {avecParams && <>
          {interne && <label>SIRET <small>(facultatif)</small><input inputMode="numeric" value={siret} onChange={(e) => setSiret(e.target.value)} /></label>}
          <AdresseInput label="Point de départ (adresse d’où il part pour ses tournées)" value={f.adresse_depart} geo={f.depart_lat != null && f.depart_lon != null}
            onChange={(a) => setF((o) => ({ ...o, adresse_depart: a.adresse, depart_lat: a.lat, depart_lon: a.lon }))} />
          {interne ? (
            <div className="row2">
              <label>Prix payé par pose (€) *<input required inputMode="decimal" value={f.prix} placeholder="ex. 70" onChange={set('prix')} /></label>
              <label>Commission client ramené (€) <small>(prime quand il apporte lui-même le client)</small><input inputMode="decimal" value={f.com_client} onChange={set('com_client')} /></label>
            </div>
          ) : (<>
            <div className="row2">
              <label>Payé au minimum par intervention (€) *<input required inputMode="decimal" value={f.prix_min} onChange={set('prix_min')} /></label>
              <label>Payé au maximum (€) *<input required inputMode="decimal" value={f.prix_max} onChange={set('prix_max')} /></label>
            </div>
            <label>Commission client ramené (€) <small>(prime quand il apporte lui-même le client)</small><input inputMode="decimal" value={f.com_client} onChange={set('com_client')} /></label>
          </>)}
          {avecSociete && <div className="row2">
            <label>Carburant<select value={f.carburant} onChange={set('carburant')}><option value="">Général{carbGeneral ? ` (${carbGeneral})` : ''}</option>{CARBURANTS.map((c) => <option key={c.key} value={c.key}>{c.label}{prixCarb?.prix[c.key] != null ? ` — ${prixCarb.prix[c.key]!.toFixed(2).replace('.', ',')} € aujourd’hui` : ''}</option>)}</select></label>
            <label>Prix du litre (€)<div className="inline"><input inputMode="decimal" value={f.prixLitre} placeholder={String(reglages.gazole).replace('.', ',')} onChange={set('prixLitre')} />
              <button type="button" className="btn" disabled={!prixCarb} title={prixCarb ? `Prix moyen du jour en Île-de-France (${prixCarb.stations} stations)` : 'Prix du jour indisponibles'} onClick={prixDuJour}>Prix du jour</button></div></label>
          </div>}
          <div className="row2">
            <label>Commence à<input type="time" value={f.debut} onChange={set('debut')} /></label>
            <label>Finit à<input type="time" value={f.fin} onChange={set('fin')} /></label>
          </div>
          {avecSociete && <fieldset className="zones"><legend>Zones qu’il fait <small>(décoche celles qu’il ne fait pas ; pris en compte par les suggestions de rendez-vous)</small></legend>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px' }}>{DEPS_IDF.map((d) => (
              <label key={d.dep} style={{ display: 'flex', alignItems: 'center', gap: 6 }}><input type="checkbox" checked={!exclus.includes(d.dep)} onChange={() => setExclus(exclus.includes(d.dep) ? exclus.filter((x) => x !== d.dep) : [...exclus, d.dep])} />{d.dep} · {d.nom}</label>))}</div>
          </fieldset>}
        </>}

        {!edition && <p className="muted small">📱 À l’enregistrement, {type === 'Calibreur' ? 'l’entreprise reçoit par e-mail (et SMS) le lien de son espace et son code : tous ses employés utilisent ce même lien' : 'il reçoit par SMS le lien de son app et son code d’accès'}. Pas de compte ni de mot de passe.</p>}
        {err && <p className="error" role="alert">{err}</p>}
        <div className="actions"><button type="button" className="btn" onClick={onClose}>Annuler</button><button className="btn primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button></div>
      </form>
    </div>)
}
