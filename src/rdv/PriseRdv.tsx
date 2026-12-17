import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { ecrire, EN_ATTENTE } from '../offline/ecrire'
import type { Dossier } from '../dossiers/types'
import SuggestionsRdv, { type Candidat, type Fenetre } from './SuggestionsRdv'
import { usePartenaireDuDossier } from './PrixPartenaire'
import { PLANNING_DEFAUT, lirePlanning, planningPour, planningUrgent, type Planning } from './planning'
import { reglages } from './data'
import { isoDate, type RdvPris } from './suggestions'
import { hhmm } from '../tarifs/trajetHoraire'
import { detailPrix, horsZone, type Partenaire } from '../tarifs/grille'
import { chargerCommunes, trouverCommune } from '../tarifs/communes'
import { geocoder } from './AdresseInput'
import { qProfiles } from '../offline/queries'
import { notifyPush, envoyerAuTechnicien } from '../dispatch/api'
import { missingForTech } from '../dispatch/missing'
import DateChamp from '../ui/DateChamp'

const DEPOT_DEFAUT = { lat: 48.8534, lon: 2.3488 }
const minutesDe = (h: string | null | undefined) => { const m = /^(\d{1,2}):(\d{2})/.exec(h ?? ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null }

/** Suggestions de créneau pour ce dossier : tournée déjà planifiée du technicien assigné ; sans technicien, le système compare tous les techniciens et partenaires. Le choix reste libre. */
function SuggestionsDossier({ dossier, partenaire, onChange }: { dossier: Dossier; partenaire: Partenaire | null; onChange: () => void }) {
  const [planning, setPlanning] = useState<Planning>(PLANNING_DEFAUT)
  const [tempMin, setTempMin] = useState(5)
  const [prixLitre, setPrixLitre] = useState(1.75)
  const [noms, setNoms] = useState<Record<string, string>>({})
  const [internes, setInternes] = useState<Set<string>>(new Set())   // techniciens employés : le rendez-vous leur est affecté directement, sans accepter / refuser
  const [changer, setChanger] = useState(false)
  const [fenetre, setFenetre] = useState<Fenetre | null>(/^matin$/i.test(dossier.creneau ?? '') ? 'matin' : /^apr[eè]s-midi$/i.test(dossier.creneau ?? '') ? 'apres-midi' : null)
  const [tous, setTous] = useState<{ id: string; nom: string; horsZone: boolean }[]>([])
  const [manuel, setManuel] = useState({ tech: '', date: '', heure: '09:00' })
  const [candidats, setCandidats] = useState<Candidat[] | null>(null)
  const [err, setErr] = useState('')
  const [envoi, setEnvoi] = useState(false)
  // Technicien interne : dès que le rendez-vous lui est affecté et que le dossier est complet, il part dans son application (aucune réponse attendue)
  const interneAEnvoyer = !!(dossier.technicien_id && internes.has(dossier.technicien_id) && dossier.date_intervention && dossier.heure_intervention && !dossier.sent_to_tech_at && missingForTech(dossier).length === 0)
  // un seul envoi par dossier + technicien tant que le précédent n'est pas revenu, et pas de nouvel essai automatique après un échec (sinon envoi et notification en double)
  const envoiAuto = useRef('')
  useEffect(() => {
    const cle = `${dossier.id}:${dossier.technicien_id}`
    if (!interneAEnvoyer) { envoiAuto.current = ''; return }
    if (envoiAuto.current === cle) return
    envoiAuto.current = cle
    void envoyerAuTechnicien(dossier.id).then((m) => { if (m) setErr(`Envoi au technicien impossible : ${m}`); else onChange() })
  }, [interneAEnvoyer, dossier.id, dossier.technicien_id]) // eslint-disable-line react-hooks/exhaustive-deps
  // Dernière proposition de rendez-vous faite au technicien (acceptée / refusée / en attente), relue toutes les 15 s
  const [prop, setProp] = useState<{ id: string; technicien_id: string; statut: 'en_attente' | 'accepte' | 'refuse' | 'annule'; motif_refus: string | null; date_rdv: string; heure_debut: string } | null>(null)
  useEffect(() => {
    let vivant = true
    const lire = async () => { const { data, error } = await supabase.from('rdv_propositions').select('id,technicien_id,statut,motif_refus,date_rdv,heure_debut').eq('dossier_id', dossier.id).order('created_at', { ascending: false }).limit(1); if (vivant && !error) { const n = ((data ?? [])[0] as typeof prop) ?? null; setProp((o) => { if (o && n && o.statut !== n.statut && n.statut === 'accepte') onChange(); return n }) } }
    void lire(); const t = setInterval(() => { if (document.visibilityState === 'visible') void lire() }, 15000)
    return () => { vivant = false; clearInterval(t) }
  }, [dossier.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const [annulation, setAnnulation] = useState<'' | 'confirmer' | 'en_cours'>('')
  const [urgent, setUrgent] = useState(false)   // « Urgent » : caler le client dans la journée, entre les rendez-vous déjà pris
  const [bilan, setBilan] = useState<{ configures: number; horsZone: number; commune: string | null } | null>(null)   // pourquoi aucun candidat
  const [sansCompte, setSansCompte] = useState<string[]>([])   // partenaires configurés mais sans compte d'accès
  useEffect(() => { lirePlanning().then(setPlanning).catch(() => undefined); reglages().then((r) => { setTempMin(r.meteo.tempMin); setPrixLitre(r.tarifs.gazole) }).catch(() => undefined) }, [])
  useEffect(() => {
    let vivant = true
    ;(async () => {
      // partenaires configurés (point de départ) qui n'ont pas de compte : on ne peut pas leur affecter de rendez-vous, on le dit
      Promise.all([supabase.from('partenaires_tarif').select('contact_id,depart_lat'), supabase.from('profiles').select('contact_id').not('contact_id', 'is', null), supabase.from('contacts').select('id,prenom,nom,entreprise').in('type', ['Technicien', 'Partenaire technicien', 'Partenaire'])]).then(([f, pr, c]) => {
        const avecCompte = new Set(((pr.data ?? []) as { contact_id: string }[]).map((x) => x.contact_id))
        const sans = ((f.data ?? []) as { contact_id: string; depart_lat: number | null }[]).filter((x) => x.depart_lat != null && !avecCompte.has(x.contact_id)).map((x) => { const k = ((c.data ?? []) as { id: string; prenom: string; nom: string; entreprise: string | null }[]).find((y) => y.id === x.contact_id); return k ? (k.entreprise || `${k.prenom} ${k.nom}`.trim()) : '' }).filter(Boolean)
        if (vivant) setSansCompte(sans)
      }).catch(() => undefined)
      const profs = (await qProfiles().catch(() => [])).filter((p) => p.role === 'technicien' && p.active !== false && (!dossier.technicien_id || changer || p.id === dossier.technicien_id))
      if (!profs.length) { if (vivant) setCandidats([]); return }
      const d0 = new Date(), debut = isoDate(d0), fin = isoDate(new Date(d0.getTime() + 4 * 86400_000))
      const [{ data: rows }, { data: parts }] = await Promise.all([
        supabase.from('dossiers').select('id,numero,client_nom,rdv_commune,rdv_lat,rdv_lon,rdv_code_insee,date_intervention,heure_intervention,heure_fin_intervention,technicien_id').in('technicien_id', profs.map((p) => p.id)).gte('date_intervention', debut).lte('date_intervention', fin),
        supabase.from('partenaires_tarif').select('*').in('contact_id', profs.map((p) => p.contact_id).filter(Boolean) as string[]),
      ])
      const fiches = new Map(((parts ?? []) as Partenaire[]).map((x) => [x.contact_id, x]))
      const communes = await chargerCommunes().catch(() => null)
      const reg = await reglages().catch(() => null)
      const commune = communes && dossier.rdv_lat != null && dossier.rdv_lon != null ? trouverCommune(communes, { insee: dossier.rdv_code_insee, lat: dossier.rdv_lat, lon: dossier.rdv_lon }) : null
      setNoms(Object.fromEntries(profs.map((p) => [p.id, p.nom ?? ''])))
      const cids = profs.map((p) => p.contact_id).filter(Boolean) as string[]
      const { data: cts } = cids.length ? await supabase.from('contacts').select('id,type').in('id', cids) : { data: [] }
      const typeDe = new Map(((cts ?? []) as { id: string; type: string }[]).map((c) => [c.id, c.type]))
      if (vivant) setInternes(new Set(profs.filter((p) => p.contact_id && typeDe.get(p.contact_id) === 'Technicien').map((p) => p.id)))
      const hz = new Set<string>(), configures = new Set<string>()
      const out: Candidat[] = profs.flatMap((p): Candidat[] => {
        const par: Record<string, RdvPris[]> = {}
        for (const r of (rows ?? []) as Partial<Dossier>[]) {
          const d = minutesDe(r.heure_intervention)
          if (r.technicien_id !== p.id || r.id === dossier.id || r.rdv_lat == null || r.rdv_lon == null || !r.date_intervention || d == null) continue
          const f = minutesDe(r.heure_fin_intervention) ?? d + planning.dureeMaxMin
          ;(par[r.date_intervention.slice(0, 10)] ??= []).push({ id: r.id!, label: `${r.client_nom ?? r.numero ?? 'Rendez-vous'}${r.rdv_commune ? ` · ${r.rdv_commune}` : ''}`, lat: r.rdv_lat, lon: r.rdv_lon, debut: d, fin: f, dep: r.rdv_code_insee?.slice(0, 2) })
        }
        const fiche = (p.contact_id && fiches.get(p.contact_id)) || (dossier.technicien_id === p.id ? partenaire : null)
        // un technicien n'est proposé que s'il est configuré (Réglages › Tarifs partenaires) avec son point de départ
        if (!fiche || fiche.depart_lat == null || fiche.depart_lon == null) return []
        configures.add(p.id)
        // partenaire qui ne dessert pas le département du client : jamais proposé
        if (fiche && commune && horsZone(fiche, commune.dep)) { hz.add(p.id); return [] }
        const tarif: Candidat['tarif'] = !fiche ? { etat: 'salarie', prix: null }
          : fiche.grille && commune ? { etat: 'ok', prix: detailPrix(fiche.grille, fiche, commune.code_insee, commune.nom, reg?.tarifs.pas ?? 1, null)?.prix ?? null } : { etat: 'grille', prix: null }
        // technicien salarié (pas de fiche de départ) : point de départ par défaut = Paris centre, pour qu'un jour vide ne paraisse pas « gratuit »
        return [{ id: p.id, nom: p.nom, depot: fiche?.depart_lat != null && fiche.depart_lon != null ? { lat: fiche.depart_lat, lon: fiche.depart_lon } : DEPOT_DEFAUT, rdvsParJour: par, planning: planningPour(fiche, planning), maxParJour: fiche?.interventions_max ?? planning.maxParJour, conso: fiche ? Number(fiche.conso) : 9, tarif }]
      })
      if (vivant) { setBilan({ configures: configures.size, horsZone: hz.size, commune: commune ? `${commune.nom} (${commune.dep})` : null }); setCandidats(out); setTous(profs.filter((p) => configures.has(p.id) || hz.has(p.id)).map((p) => ({ id: p.id, nom: p.nom ?? 'Technicien', horsZone: hz.has(p.id) }))) }
    })().catch(() => { if (vivant) setCandidats([]) })
    return () => { vivant = false }
  }, [dossier.id, dossier.technicien_id, planning.dureeMaxMin, changer]) // eslint-disable-line react-hooks/exhaustive-deps
  // Lieu d'intervention = l'adresse du rendez-vous ; à défaut, on repart de l'adresse du client
  async function utiliserAdresseClient() {
    setErr('')
    const l = dossier.client_adresse ? await geocoder(dossier.client_adresse).catch(() => null) : null
    if (!l) return setErr('Adresse d’intervention introuvable : corrige-la dans le formulaire ci-dessous.')
    const r = await ecrire({ table: 'dossiers', action: 'update', values: { rdv_adresse: l.label ?? dossier.client_adresse, rdv_lat: l.lat, rdv_lon: l.lon, rdv_code_insee: l.codeInsee ?? null, rdv_commune: l.commune ?? null }, match: { id: dossier.id }, label: 'Adresse d’intervention', dossierId: dossier.id })
    if (!r.ok) setErr(r.error ?? 'Enregistrement impossible.'); else { if (r.enAttente) setErr(EN_ATTENTE); onChange() }
  }
  // L'adresse d'intervention saisie par le client dans son lien est localisée toute seule (une fois), sans clic : c'est elle que le système utilise pour planifier
  const auto = useRef('')
  useEffect(() => {
    if (dossier.rdv_lat != null || dossier.rdv_lon != null || !dossier.client_adresse || auto.current === dossier.id) return
    auto.current = dossier.id
    void utiliserAdresseClient()
  }, [dossier.id, dossier.rdv_lat, dossier.rdv_lon, dossier.client_adresse]) // eslint-disable-line react-hooks/exhaustive-deps
  if (dossier.rdv_lat == null || dossier.rdv_lon == null) return (
    <div className="alert-o" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
      <span>📍 Pas de lieu d’intervention localisé : il faut l’adresse pour proposer des créneaux.</span>
      {dossier.client_adresse && <button type="button" className="btn primary" onClick={() => void utiliserAdresseClient()}>Utiliser l’adresse d’intervention ({dossier.client_adresse.slice(0, 40)})</button>}
      {err && <span className="error" role="alert">{err}</span>}
    </div>)
  if (candidats && candidats.length === 0) return (
    <div className="alert-o" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
      <span>{sansCompte.length > 0 && (!bilan || bilan.configures === 0)
        ? `👷 ${sansCompte.join(', ')} ${sansCompte.length > 1 ? 'sont configurés' : 'est configuré'}, mais ${sansCompte.length > 1 ? 'n’ont' : 'n’a'} pas de compte d’accès : sans compte, impossible de lui attribuer un rendez-vous. Crée-le dans Tarifs partenaires.`
        : !bilan || bilan.configures === 0
        ? '👷 Aucun technicien partenaire configuré : pas de suggestion de rendez-vous possible.'
        : `👷 Aucun technicien configuré pour cette zone${bilan?.commune ? ` (${bilan.commune})` : ''} : pas de suggestion de rendez-vous possible.`}</span>
      <Link className="btn primary" to="/reglages/tarifs">Configurer un technicien</Link>
    </div>)
  const retenu = dossier.date_intervention && dossier.heure_intervention ? { date: dossier.date_intervention.slice(0, 10), debut: (minutesDe(dossier.heure_intervention) ?? 0) } : null
  const jourLong = (d: string) => new Date(`${d}T12:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <>
      <p className="prise-lieu">📍 <b>{dossier.rdv_adresse ?? dossier.client_adresse ?? '—'}</b></p>
      {retenu && <div className="prise-retenu">
        <span>✔</span>
        <div><b style={{ textTransform: 'capitalize' }}>{jourLong(retenu.date)}</b> · à partir de <b>{hhmm(retenu.debut / 60)}</b>{dossier.technicien_id ? ` · ${noms[dossier.technicien_id] ?? 'technicien affecté'}` : ''}</div>
        <button type="button" className="sugg-more" onClick={() => setChanger((c) => !c)}>{changer ? 'Fermer' : 'Changer'}</button>
        {annulation === '' && <button type="button" className="sugg-more" style={{ color: 'var(--red)' }} onClick={() => setAnnulation('confirmer')}>Annuler</button>}
        {annulation !== '' && <span className="prise-annule" role="alert" style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <b>Annuler ce rendez-vous ?</b>{dossier.sent_to_tech_at ? <small>Le technicien l’avait déjà reçu : préviens-le.</small> : null}
          <button type="button" className="btn danger" disabled={annulation === 'en_cours'} onClick={async () => {
            setAnnulation('en_cours'); setErr('')
            const r = await ecrire({ table: 'dossiers', action: 'update', values: { date_intervention: null, heure_intervention: null, heure_fin_intervention: null, creneau: null, technicien_id: null, sent_to_tech_at: null, tech_seen_at: null }, match: { id: dossier.id }, label: 'Rendez-vous annulé', dossierId: dossier.id })
            if (!r.ok) { setErr(`Annulation impossible : ${r.error ?? ''}`); setAnnulation(''); return }
            await ecrire({ table: 'rdv_propositions', action: 'update', values: { statut: 'annule' }, match: { dossier_id: dossier.id, statut: 'en_attente' }, label: 'Proposition annulée', dossierId: dossier.id })
            if (r.enAttente) setErr(EN_ATTENTE)
            setAnnulation(''); setChanger(false); onChange()   // la journée du technicien est libérée : les prochaines suggestions et les tournées se recalculent
          }}>{annulation === 'en_cours' ? 'Annulation…' : 'Oui, annuler'}</button>
          <button type="button" className="btn" onClick={() => setAnnulation('')}>Non</button></span>}
      </div>}
      {retenu && dossier.technicien_id && (() => {
        const nom = noms[dossier.technicien_id!] ?? 'le technicien'
        if (internes.has(dossier.technicien_id!)) {
          if (dossier.sent_to_tech_at) return <p className="okmsg" role="status">✓ Rendez-vous programmé pour {nom} : il le voit dans son application.</p>
          if (missingForTech(dossier).length > 0) return <p className="muted small">Rendez-vous programmé pour {nom}. Complète le dossier (il manque {missingForTech(dossier).join(', ')}) : il lui sera envoyé tout de suite après.</p>
          if (err) return <button type="button" className="btn primary" onClick={() => { setErr(''); void envoyerAuTechnicien(dossier.id).then((m) => { if (m) setErr(`Envoi au technicien impossible : ${m}`); else onChange() }) }}>Réessayer l’envoi à {nom}</button>
          return <p className="muted small" role="status">Envoi à {nom}…</p>
        }
        const courante = prop && prop.technicien_id === dossier.technicien_id && prop.date_rdv === dossier.date_intervention?.slice(0, 10) ? prop : null
        if (dossier.sent_to_tech_at || courante?.statut === 'accepte') return <p className="okmsg" role="status">✓ Rendez-vous accepté par {nom} : il le voit dans son application.</p>
        if (courante?.statut === 'en_attente') return <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', margin: '8px 0' }}><span className="chip blue">Proposé à {nom} · en attente de sa réponse…</span>
          <button type="button" className="btn small-btn" onClick={async () => { await supabase.from('rdv_propositions').update({ statut: 'annule' }).eq('id', courante.id); setProp({ ...courante, statut: 'annule' }) }}>Annuler la proposition</button></div>
        if (courante?.statut === 'refuse') return <p className="alert-o" role="alert">✖ {nom} a refusé ce rendez-vous{courante.motif_refus ? ` : « ${courante.motif_refus} »` : ''}. Choisis un autre créneau ou un autre technicien (« Changer »).</p>
        return (
          <div className="prise-envoi" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', margin: '8px 0' }}>
            <span className="chip amber">Affecté à {nom} · pas encore proposé : il ne le voit pas</span>
            {missingForTech(dossier).length === 0
              ? <button type="button" className="btn primary" disabled={envoi} onClick={async () => {
                  setEnvoi(true); setErr('')
                  await supabase.from('rdv_propositions').update({ statut: 'annule' }).eq('dossier_id', dossier.id).eq('statut', 'en_attente')
                  const { data, error } = await supabase.from('rdv_propositions').insert({ dossier_id: dossier.id, technicien_id: dossier.technicien_id, date_rdv: dossier.date_intervention!.slice(0, 10), heure_debut: dossier.heure_intervention, duree_min: Math.round(planning.dureeMaxMin), adresse: dossier.rdv_adresse ?? dossier.client_adresse, commune: dossier.rdv_commune, prix: dossier.prix_partenaire ?? null }).select('id,technicien_id,statut,motif_refus,date_rdv,heure_debut').single()
                  setEnvoi(false)
                  if (error || !data) return setErr(`Proposition impossible : ${error?.message.replace(/^.*?: /, '') ?? 'erreur'}`)
                  setProp(data as typeof prop); void notifyPush(dossier.id, 'proposition')
                }}>{envoi ? 'Envoi…' : `Proposer à ${nom}`}</button>
              : <span className="muted small">Complète d’abord le dossier : il manque {missingForTech(dossier).join(', ')}.</span>}
          </div>)
      })()}
      {(!retenu || changer) && <div className="prise-q">
        <button type="button" className={urgent ? 'btn danger on' : 'btn danger'} aria-pressed={urgent} onClick={() => setUrgent(!urgent)} title="Cherche un créneau aujourd’hui, en s’intercalant dans la tournée du technicien">⚡ Urgent : caler aujourd’hui</button>
        {!urgent && <span>Le client préfère</span>}
        {!urgent && <div className="choix choix-ligne">{([[null, 'Peu importe'], ['matin', 'Le matin'], ['apres-midi', 'L’après-midi'], ['soir', 'Le soir']] as const).map(([k, l]) => <button type="button" key={String(k)} className={fenetre === k ? 'on' : ''} onClick={() => setFenetre(k)}>{l}</button>)}</div>}
      </div>}
      {(!retenu || changer) && <SuggestionsRdv fenetre={urgent ? null : fenetre} clientDep={dossier.rdv_code_insee?.slice(0, 2) ?? null} client={{ lat: dossier.rdv_lat, lon: dossier.rdv_lon }} candidats={(candidats ?? []).map((c) => (urgent ? { ...c, planning: planningUrgent(c.planning ?? planning) } : c))} planning={urgent ? planningUrgent(planning) : planning} tempMin={tempMin} prixLitre={prixLitre} actuel={retenu}
        titre=""
        onChoisir={async (c) => {
          setErr('')
          const patch: Record<string, unknown> = { date_intervention: c.date, heure_intervention: hhmm(c.debut / 60), creneau: creneauDe(c.debut) }
          if (c.tech.id && c.tech.id !== dossier.technicien_id) Object.assign(patch, changementTech(dossier))
          if (c.tech.id) patch.technicien_id = c.tech.id
          const r = await ecrire({ table: 'dossiers', action: 'update', values: patch, match: { id: dossier.id }, label: 'Rendez-vous', dossierId: dossier.id })
          if (r.ok && 'sent_to_tech_at' in patch) await annulerPropositions(dossier.id)
          if (!r.ok) setErr(r.error ?? 'Enregistrement impossible.'); else { if (r.enAttente) setErr(EN_ATTENTE); setChanger(false); onChange() }
        }} />}
      {(!retenu || changer) && tous.length > 0 && (
        <details className="prise-manuel">
          <summary>Choisir moi-même : autre date, autre technicien, partenaire hors zone</summary>
          <div className="prise-manuel-form">
            <label>Technicien ou partenaire<select value={manuel.tech} onChange={(e) => setManuel({ ...manuel, tech: e.target.value })}>
              <option value="">— choisir —</option>{tous.map((t) => <option key={t.id} value={t.id}>{t.nom}{t.horsZone ? ' (hors zone)' : ''}</option>)}</select></label>
            <label>Date<DateChamp value={manuel.date} onChange={(v) => setManuel({ ...manuel, date: v })} /></label>
            <label>Heure de début<input type="time" value={manuel.heure} onChange={(e) => setManuel({ ...manuel, heure: e.target.value })} /></label>
            <button type="button" className="btn primary" disabled={!manuel.tech || !manuel.date || !manuel.heure} onClick={async () => {
              setErr('')
              const h = Number(manuel.heure.slice(0, 2)) * 60 + Number(manuel.heure.slice(3, 5))
              const r = await ecrire({ table: 'dossiers', action: 'update', values: { date_intervention: manuel.date, heure_intervention: manuel.heure, technicien_id: manuel.tech, creneau: creneauDe(h), ...(manuel.tech !== dossier.technicien_id ? changementTech(dossier) : {}) }, match: { id: dossier.id }, label: 'Rendez-vous', dossierId: dossier.id })
              if (!r.ok) setErr(r.error ?? 'Enregistrement impossible.'); else { if (r.enAttente) setErr(EN_ATTENTE); setChanger(false); onChange() }
            }}>Valider ce rendez-vous</button>
          </div>
          {tous.find((t) => t.id === manuel.tech)?.horsZone && <p className="alert-o" style={{ margin: '8px 0 0' }}>⚠ Ce partenaire ne dessert pas cette zone : le rendez-vous est possible, mais le prix du modèle ne s’applique pas, à voir avec lui.</p>}
        </details>)}
      {err && <p className="error" role="alert">{err}</p>}
    </>)
}


/** Prise de rendez-vous : en haut de « Infos client », les prochains créneaux possibles sont déjà proposés ; on clique sur celui qui convient. */
// Créneau au format lu par le formulaire et la météo (« Matin » / « Après-midi ») : un seul format partout.
const creneauDe = (minutes: number) => (minutes < 12 * 60 ? 'Matin' : 'Après-midi')
// Changement de technicien : l'ancien envoi ne vaut plus pour le nouveau (il doit le recevoir à son tour).
const changementTech = (d: Dossier) => (d.sent_to_tech_at || d.tech_seen_at ? { sent_to_tech_at: null, tech_seen_at: null } : {})
const annulerPropositions = (dossierId: string) => ecrire({ table: 'rdv_propositions', action: 'update', values: { statut: 'annule' }, match: { dossier_id: dossierId, statut: 'en_attente' }, label: 'Proposition annulée', dossierId })

export default function PriseRdv({ dossier, onChange }: { dossier: Dossier; onChange: () => void }) {
  const { partenaire } = usePartenaireDuDossier(dossier)
  return (
    <div className="card prise-rdv" aria-label="Prise de rendez-vous">
      <h3 style={{ marginTop: 0 }}>Prendre rendez-vous</h3>
      <SuggestionsDossier dossier={dossier} partenaire={partenaire} onChange={onChange} />
    </div>)
}
