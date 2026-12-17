import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { useAuth } from '../lib/auth'
import { useOnline } from '../offline/hooks'
import { formatPlate, isPlate, num } from '../lib/validators'
import { EQUIPEMENTS, EQUIP_LABEL, VITRAGES, VITRAGE_DEFAUT, type Dossier, type EquipVal, type Profile } from './types'
import { mergeForm } from './formMerge'
import AdresseInput, { geocoder } from '../rdv/AdresseInput'
import CommuneInput from '../rdv/CommuneInput'
import { Choix, OuiNon } from '../ui/Choix'
import { buildTemplate, CIRCONSTANCE_TAGS, cleanTags, MAX_NOTES } from '../../supabase/functions/circonstance-ia/lib.ts'
import DateChamp from '../ui/DateChamp'

type F = Record<string, string>
const s = (v: unknown) => (v == null ? '' : String(v))
const hm = (v: unknown) => s(v).slice(0, 5)
const jourParis = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())   // « 09:00:00 » → « 09:00 » (champ heure)

function init(d?: Dossier): F & { equip: string } {
  const e = d?.equipements ?? {}
  return {
    plaque: s(d?.plaque), vin: s(d?.vin), marque: s(d?.marque), modele: s(d?.modele), annee: s(d?.annee), finition: s(d?.finition),
    vitrage: s(d?.vitrage) || VITRAGE_DEFAUT,
    client_prenom: s(d?.client_prenom), client_nom: s(d?.client_nom), client_telephone: s(d?.client_telephone), client_email: s(d?.client_email), client_adresse: s(d?.client_adresse),
    assureur: s(d?.assureur), n_contrat: s(d?.n_contrat), n_sinistre: s(d?.n_sinistre),
    date_sinistre: s(d?.date_sinistre), date_declaration: s(d?.date_declaration), franchise: s(d?.franchise),
    lieu_sinistre: s(d?.lieu_sinistre), lieu_sinistre_insee: s(d?.lieu_sinistre_insee),
    // Circonstances : texte enregistré (contexte_sinistre), mots-clés (circonstance_tags, liste séparée par des virgules), note courte (locale, jamais enregistrée)
    contexte_sinistre: s(d?.contexte_sinistre), circ_tags: cleanTags(d?.circonstance_tags).join(','), circ_notes: '',
    date_intervention: s(d?.date_intervention), creneau: s(d?.creneau), ref_pare_brise: s(d?.ref_pare_brise),
    heure_intervention: hm(d?.heure_intervention), heure_fin_intervention: hm(d?.heure_fin_intervention),
    // position de l'adresse d'intervention (autocomplétion) : sert à la météo, au prix du partenaire et au parking
    rdv_adresse: s(d?.rdv_adresse), rdv_lat: s(d?.rdv_lat), rdv_lon: s(d?.rdv_lon), rdv_code_insee: s(d?.rdv_code_insee), rdv_commune: s(d?.rdv_commune),
    // 10/12/2026 (audit) : la case reflète aussi la réponse « Un calibrage est-il nécessaire ? » (en haut du dossier) : les deux disent la même chose
    calibrage_requis: d?.calibrage_requis || d?.calibrage_reponse === 'oui' ? '1' : '', technicien_id: s(d?.technicien_id), calibreur_id: s(d?.calibreur_id),
    montant_vitrage: s(d?.montant_vitrage), montant_pose: s(d?.montant_pose), montant_accessoires: s(d?.montant_accessoires), montant_calibrage: s(d?.montant_calibrage), franchise_offerte: d?.franchise_offerte ? '1' : '',
    total_assureur: s(d?.total_assureur),
    equip: JSON.stringify(Object.fromEntries(EQUIPEMENTS.map(([k]) => [k, e[k] ?? 'verifier']))),
    // question facultative posée par l'équipe : gros boîtier derrière le rétroviseur (indice caméra / capteur de pluie)
    boitier: s((e as Record<string, string>).boitier_retro),
  }
}

export default function DossierForm({ dossier, techniciens, calibreurs, onSave, onCancel }: {
  dossier?: Dossier; techniciens: Profile[]; calibreurs: { id: string; label: string }[]
  // onSave renvoie un texte d'erreur à afficher dans le formulaire (jamais caché hors écran), ou rien si tout va bien
  onSave: (row: Record<string, unknown>) => Promise<string | void>; onCancel?: () => void
}) {
  const { isStaff, session } = useAuth()
  const online = useOnline()
  const [f, setF] = useState(init(dossier))
  const [decl, setDecl] = useState<'' | 'oui' | 'non'>(dossier?.date_declaration ? 'oui' : '')
  // Valeurs de départ (dernière synchronisation) : ce qui en diffère est une saisie en cours, jamais écrasée par un rafraîchissement
  const base = useRef(f)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [ok, setOk] = useState('')
  const plateRef = useRef<HTMLInputElement>(null)
  // Rédaction des circonstances : dernière phrase proposée (gabarit ou IA) et état de l'appel ; `fRef` = formulaire courant vu depuis une promesse
  const [ia, setIa] = useState<{ kind: 'busy' | 'ok' | 'ko' | 'info'; text: string } | null>(null)
  const lastProp = useRef('')
  const iaSeq = useRef(0)
  const fRef = useRef(f); fRef.current = f
  useEffect(() => { if (!ok) return; const t = setTimeout(() => setOk(''), 3000); return () => clearTimeout(t) }, [ok])
  // Le dossier a été rechargé (rafraîchissement automatique, remplissage par IA…) : on fusionne au lieu de remonter le formulaire
  useEffect(() => {
    if (!dossier) return
    const next = init(dossier), prev = base.current
    base.current = next
    setF((cur) => mergeForm(cur, prev, next))
  }, [dossier])
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }))
  const equip = JSON.parse(f.equip) as Record<string, EquipVal>
  const tags = cleanTags(f.circ_tags.split(','))
  const circCtx = { vitrage: f.vitrage, date_sinistre: f.date_sinistre, marque: f.marque, modele: f.modele, tags, notes: f.circ_notes }
  const gabarit = buildTemplate(circCtx)

  const inp = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    props.type === 'date'   // 15/12/2026 : calendrier maison
      ? <label>{label}<DateChamp value={f[k] ?? ''} min={typeof props.min === 'string' ? props.min : undefined} max={typeof props.max === 'string' ? props.max : undefined} onChange={(v) => set(k, v)} /></label>
      : <label>{label}<input value={f[k]} onChange={(e) => set(k, e.target.value)} {...props} /></label>
  )

  const toggleTag = (t: string) => set('circ_tags', (tags.includes(t as (typeof tags)[number]) ? tags.filter((x) => x !== t) : [...tags, t]).join(','))

  // « Rédiger » : le gabarit local remplit le champ tout de suite ; la version IA le remplace à son arrivée, sauf si l'opérateur a retouché le texte entre-temps
  async function rediger() {
    const cur = f.contexte_sinistre.trim()
    if (cur && cur !== lastProp.current && !confirm('Remplacer le texte actuel des circonstances ?')) return
    set('contexte_sinistre', gabarit); lastProp.current = gabarit
    if (!dossier?.id) { setIa({ kind: 'info', text: 'Gabarit inséré. La rédaction par l’IA sera possible une fois le dossier créé.' }); return }
    if (!online) { setIa({ kind: 'info', text: 'Hors ligne : gabarit inséré, relisez puis Enregistrez.' }); return }
    const seq = ++iaSeq.current
    setIa({ kind: 'busy', text: 'Rédaction…' })
    const { data, error } = await supabase.functions.invoke('circonstance-ia', { body: { dossier_id: dossier.id, tags, notes: f.circ_notes } })
    if (seq !== iaSeq.current) return
    const phrase = typeof data?.phrase === 'string' ? data.phrase.trim() : ''
    if (error || !phrase) {
      let m = 'Rédaction par l’IA indisponible : gabarit conservé.'
      try { const r = (error as { context?: Response } | null)?.context; if (r?.status === 429) m = 'Trop de rédactions : réessayez dans quelques minutes (gabarit conservé).' } catch { /* message par défaut */ }
      setIa({ kind: 'ko', text: m }); return
    }
    if (fRef.current.contexte_sinistre !== gabarit) { setIa({ kind: 'info', text: 'Texte modifié entre-temps : la phrase de l’IA n’a pas été appliquée.' }); return }
    set('contexte_sinistre', phrase); lastProp.current = phrase
    setIa({ kind: 'ok', text: 'Phrase proposée par l’IA : relisez, modifiez si besoin, puis Enregistrez.' })
  }
  function effacerCirc() {
    iaSeq.current++; setIa(null)
    setF((p) => ({ ...p, circ_tags: '', circ_notes: '', contexte_sinistre: p.contexte_sinistre.trim() === lastProp.current.trim() ? '' : p.contexte_sinistre }))
    lastProp.current = ''
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setOk('')
    // Plaque facultative (souvent inconnue au début : le client la donne via son avis d’impôt) ; si elle est saisie, elle doit être au bon format.
    if (f.plaque && !isPlate(f.plaque)) { setErr('Plaque invalide (format AA-123-AA).'); plateRef.current?.focus(); return }
    // Base : plaque obligatoire dès que le dossier dépasse « Accord assureur » (contrainte dossiers_plaque_requise_chk)
    if (dossier && !f.plaque && !['Nouveau', 'Infos client reçues', 'Garantie vérifiée', 'Accord assureur', 'Annulé'].includes(dossier.statut)) { setErr('Plaque obligatoire à partir du statut « Planifié ».'); plateRef.current?.focus(); return }
    // Création : seuls le téléphone et l'e-mail du client sont obligatoires (le lien du portail part par là).
    if (!dossier && !/^(0|\+?33|0033)[1-9]\d{8}$/.test(f.client_telephone.replace(/[\s.-]/g, ''))) { setErr('Téléphone du client obligatoire (10 chiffres, ex. 06 12 34 56 78).'); return }
    if (!dossier && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.client_email.trim())) { setErr('E-mail du client obligatoire.'); return }
    setErr(''); setBusy(true)
    const t = (k: string) => f[k].trim() || null
    // Ce qui part au serveur devient la référence : le rechargement qui suit reprend les valeurs enregistrées (normalisées) ;
    // ce que l'opérateur tape pendant l'envoi reste une saisie en cours. En cas d'échec, l'ancienne référence est rétablie.
    const before = base.current
    base.current = f
    // Colonnes du lot 41 (vitrage, circonstance_tags) : envoyées si la base les connaît (présentes dans le dossier chargé) ou,
    // à la création, si l'opérateur a choisi autre chose que la valeur par défaut — un dossier reste enregistrable avant la migration.
    const lot41: Record<string, unknown> = {}
    if (dossier ? 'vitrage' in dossier : f.vitrage !== VITRAGE_DEFAUT) lot41.vitrage = f.vitrage || VITRAGE_DEFAUT
    if (dossier ? 'circonstance_tags' in dossier : tags.length > 0) lot41.circonstance_tags = tags
    // Adresse saisie à la main sans choisir de proposition : on la localise (Base Adresse Nationale) pour la météo, le prix et le parking
    let geo = { lat: f.rdv_lat, lon: f.rdv_lon, insee: f.rdv_code_insee, commune: f.rdv_commune }
    // 15/12/2026 (propriétaire) : l'adresse d'intervention est saisie à part, jamais copiée de l'adresse de l’avis d’impôt
    if (f.rdv_adresse.trim().length > 3 && !(f.rdv_lat && f.rdv_lon) && navigator.onLine) {
      try { const g = await geocoder(f.rdv_adresse.trim()); if (g) geo = { lat: String(g.lat), lon: String(g.lon), insee: g.codeInsee ?? '', commune: g.commune ?? '' } } catch { /* adresse non localisée : pas bloquant */ }
    }
    // Colonnes du lot 47 (position, heure de fin) : envoyées si la base les connaît ou si elles sont renseignées
    const lot47: Record<string, unknown> = {}
    if (dossier ? 'rdv_lat' in dossier : !!geo.lat) {
      Object.assign(lot47, { rdv_adresse: t('rdv_adresse'), rdv_lat: num(geo.lat), rdv_lon: num(geo.lon), rdv_code_insee: geo.insee || null, rdv_commune: geo.commune || null })
    }
    if (!dossier && f.heure_fin_intervention) lot47.heure_fin_intervention = t('heure_fin_intervention')
    // Lieu du sinistre (SQL 88) : envoyé si la base connaît la colonne ou s'il est renseigné
    if (dossier ? 'lieu_sinistre' in dossier : !!f.lieu_sinistre.trim()) Object.assign(lot47, { lieu_sinistre: t('lieu_sinistre'), lieu_sinistre_insee: f.lieu_sinistre_insee || null })
    // Rendez-vous (date, créneau, heures, technicien) : saisis ici seulement à la création « complète ». Pour un dossier existant ils se gèrent
    // dans « Rendez-vous et technicien » ; le formulaire ne les renvoie plus (il pouvait écraser un rendez-vous pris entre-temps).
    const rdv = !dossier ? { heure_intervention: t('heure_intervention'), date_intervention: t('date_intervention'), creneau: t('creneau'), technicien_id: isStaff ? t('technicien_id') : session.user.id } : {}
    const res = await onSave({
      ...lot47, ...rdv,
      plaque: f.plaque || null, vin: t('vin'), marque: t('marque'), modele: t('modele'), annee: f.annee ? parseInt(f.annee, 10) : null, finition: t('finition'),
      // les clés hors formulaire (ex. boitier_retro, réponse du client au portail) sont conservées
      equipements: (() => { const x: Record<string, unknown> = { ...((dossier?.equipements ?? {}) as Record<string, unknown>), ...equip }; if (f.boitier) x.boitier_retro = f.boitier; else delete x.boitier_retro; return x })(), ...lot41,
      client_prenom: t('client_prenom'), client_nom: t('client_nom'), client_telephone: t('client_telephone'), client_email: t('client_email'), client_adresse: t('client_adresse'),
      assureur: t('assureur'), n_contrat: t('n_contrat'), n_sinistre: t('n_sinistre'),
      date_sinistre: t('date_sinistre'), date_declaration: t('date_declaration'), franchise: num(f.franchise), contexte_sinistre: t('contexte_sinistre'),
      ref_pare_brise: t('ref_pare_brise'),
      calibrage_requis: !!f.calibrage_requis, calibreur_id: f.calibrage_requis ? t('calibreur_id') : null,
      // 10/12/2026 (audit) : case cochée / décochée ici → la réponse du haut du dossier suit (avant : « Calibrage requis » décoché, mais
      // calibrage_reponse restait « oui » : l'en-tête, le moteur de rendez-vous et l'envoi au technicien relançaient le calibreur).
      // Case inchangée : la réponse n'est pas touchée (une réponse pas encore donnée reste « à répondre »).
      ...((dossier ? !!f.calibrage_requis !== !!(dossier.calibrage_requis || dossier.calibrage_reponse === 'oui') : !!f.calibrage_requis) ? { calibrage_reponse: f.calibrage_requis ? 'oui' as const : 'non' as const } : {}),
      montant_vitrage: num(f.montant_vitrage), montant_pose: num(f.montant_pose), montant_accessoires: num(f.montant_accessoires),
      montant_pb_pose: (num(f.montant_vitrage) ?? 0) + (num(f.montant_pose) ?? 0) || null, montant_calibrage: num(f.montant_calibrage),
      franchise_offerte: !!f.franchise_offerte, total_assureur: num(f.total_assureur),
    })
    setBusy(false)
    if (typeof res === 'string') { if (base.current === f) base.current = before; setErr(res) } else if (dossier) {
      setOk('Enregistré ✓')
      // E-mail du client corrigé : il reçoit le lien de son portail à la nouvelle adresse (« La modification de votre e-mail a bien été prise en compte »)
      const avant = (dossier.client_email ?? '').trim().toLowerCase(), apres = (t('client_email') ?? '').trim().toLowerCase()
      if (avant && apres && avant !== apres && navigator.onLine) {
        const m = await supabase.functions.invoke('send-client-link', { body: { dossier_id: dossier.id, sms: false, motif: 'email_modifie' } })
        setOk(m.error ? 'Enregistré ✓ · le lien n’a pas pu être envoyé à la nouvelle adresse (utilise « Renvoyer le lien »).' : 'Enregistré ✓ · lien du portail envoyé à la nouvelle adresse e-mail.')
      }
    }
  }

  return (
    <form onSubmit={submit} className="dform">
      <fieldset><legend>Véhicule</legend>
        <label>Plaque (facultatif)<input ref={plateRef} className="plate" value={f.plaque} placeholder="AB-123-CD" autoCapitalize="characters"
          onChange={(e) => set('plaque', formatPlate(e.target.value))} /></label>
        {/* 09/12/2026 : le VIN était chargé et enregistré mais jamais affiché */}
        <label>VIN (n° de série, case E de l’avis d’impôt)<input value={f.vin} maxLength={17} placeholder="VF3WC9HXC33531649" autoCapitalize="characters" spellCheck={false}
          onChange={(e) => set('vin', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} /></label>
        <div className="row2">{inp('marque', 'Marque')}{inp('modele', 'Modèle')}</div>
        <div className="row2">{inp('annee', 'Année', { inputMode: 'numeric' })}{inp('finition', 'Finition')}</div>
        {!!dossier?.elements_endommages?.length && <p className="hint"><b>Éléments endommagés :</b> {dossier.elements_endommages.join(' · ')}</p>}
        <label>Vitrage sinistré<select value={f.vitrage} onChange={(e) => set('vitrage', e.target.value)}>
          {VITRAGES.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}</select></label>
        <div className="equip-row"><span>Gros boîtier derrière le rétroviseur ? <small className="muted">(facultatif)</small></span>
          {/* 10/12/2026 (demande du propriétaire) : beaux boutons, les mêmes partout (src/ui/Choix.tsx) ; retoucher le choix fait l'efface (facultatif) */}
          <Choix<string> compact label="Gros boîtier derrière le rétroviseur ?" valeur={f.boitier || null} onChange={(v) => set('boitier', f.boitier === v ? '' : v)}
            options={[{ v: 'oui', l: 'Oui', ton: 'oui' }, { v: 'non', l: 'Non', ton: 'non' }, { v: 'ne_sait_pas', l: 'Ne sait pas' }]} />
        </div>
        <div className="equip">
          {EQUIPEMENTS.map(([k, label]) => (
            <div key={k} className="equip-row"><span>{label}</span>
              <Choix<EquipVal> compact label={label} valeur={equip[k] ?? null} onChange={(v) => set('equip', JSON.stringify({ ...equip, [k]: v }))}
                options={[{ v: 'oui', l: EQUIP_LABEL.oui, ton: 'oui' }, { v: 'non', l: EQUIP_LABEL.non, ton: 'non' }, { v: 'verifier', l: EQUIP_LABEL.verifier }]} />
            </div>
          ))}
        </div>
      </fieldset>

      <fieldset><legend>Client</legend>
        <div className="row2">{inp('client_prenom', 'Prénom')}{inp('client_nom', 'Nom')}</div>
        <div className="row2">{inp('client_telephone', 'Téléphone', { type: 'tel' })}{inp('client_email', 'Email', { type: 'email' })}</div>
        {inp('client_adresse', 'Adresse (avis d’impôt)')}
        <AdresseInput value={f.rdv_adresse} geo={!!(f.rdv_lat && f.rdv_lon)} onChange={(a) => setF((p) => ({ ...p, rdv_adresse: a.adresse, rdv_lat: a.lat != null ? String(a.lat) : '', rdv_lon: a.lon != null ? String(a.lon) : '',
          rdv_code_insee: a.insee ?? '', rdv_commune: a.commune ?? '' }))} />
      </fieldset>

      <fieldset><legend>Assurance</legend>
        {inp('assureur', 'Compagnie')}
        <div className="row2">{inp('n_contrat', 'N° de contrat')}{inp('n_sinistre', 'N° de sinistre')}</div>
        {inp('date_sinistre', 'Date du sinistre', { type: 'date' })}
        {/* Question posée au client juste après la date : déjà déclaré ? oui → à quelle date ; non → aujourd'hui (on déclare le jour même) */}
        <div className="equip-row"><span>Sinistre déjà déclaré à l’assurance ?</span>
          {/* 10/12/2026 (demande du propriétaire) : beaux boutons Oui / Non, les mêmes partout (src/ui/Choix.tsx) */}
          <OuiNon compact label="Sinistre déjà déclaré à l’assurance ?" valeur={decl || null}
            onChange={(x) => { setDecl(x); if (x === 'non') set('date_declaration', jourParis()); else if (f.date_declaration === jourParis()) set('date_declaration', '') }} />
        </div>
        {decl === 'oui' && inp('date_declaration', 'À quelle date ?', { type: 'date' })}
        {decl === 'non' && <p className="hint">Déclaration datée d’aujourd’hui ({jourParis().split('-').reverse().join('/')}) : on déclare le jour même.</p>}
        {f.date_declaration && f.date_sinistre && f.date_declaration < f.date_sinistre && <p className="error" role="alert">La déclaration ne peut pas précéder le sinistre.</p>}
        <CommuneInput value={f.lieu_sinistre} onChange={(c) => setF((p) => ({ ...p, lieu_sinistre: c.label, lieu_sinistre_insee: c.insee ?? '' }))} />
        {inp('franchise', 'Franchise (€)', { inputMode: 'decimal' })}
        <label>Circonstances du sinistre<textarea rows={3} maxLength={4000} value={f.contexte_sinistre} placeholder="Choisissez des mots-clés puis « Rédiger », ou saisissez le texte"
          onChange={(e) => { set('contexte_sinistre', e.target.value); if (ia?.kind === 'ok' || ia?.kind === 'info') setIa(null) }} /></label>
        <div className="circ">
          <div className="tags" role="group" aria-label="Mots-clés des circonstances">
            {CIRCONSTANCE_TAGS.map(([v, label]) => (
              <button type="button" key={v} className={tags.includes(v) ? 'tag on' : 'tag'} aria-pressed={tags.includes(v)} onClick={() => toggleTag(v)}>{label}</button>
            ))}
          </div>
          <div className="circ-row">
            <input value={f.circ_notes} maxLength={MAX_NOTES} placeholder="Note courte (ex. A7 près de Valence, camion devant)" aria-label="Note courte"
              onChange={(e) => set('circ_notes', e.target.value)} />
            <button type="button" className="btn small-btn primary" disabled={ia?.kind === 'busy'} onClick={rediger} title={online ? 'Insère le gabarit puis l’affine par l’IA' : 'Hors ligne : gabarit seul'}>
              {ia?.kind === 'busy' ? 'Rédaction…' : online ? '✨ Rédiger' : 'Rédiger (gabarit)'}</button>
            <button type="button" className="btn small-btn" disabled={!tags.length && !f.circ_notes && !f.contexte_sinistre} onClick={effacerCirc}>Effacer</button>
          </div>
          {ia ? <p className={`hint ${ia.kind === 'ok' ? 'ok' : ia.kind === 'ko' ? 'ko' : ''}`} role="status" aria-live="polite">{ia.text}</p>
            : (tags.length > 0 || f.circ_notes) && f.contexte_sinistre.trim() !== gabarit && <p className="hint">Aperçu : {gabarit}</p>}
        </div>
      </fieldset>

      <fieldset><legend>Intervention</legend>
        {dossier && <p className="hint">Date, heure et technicien : dans « Rendez-vous et technicien », plus haut.</p>}
        {!dossier && <>
        <div className="row2">{inp('date_intervention', 'Date', { type: 'date' })}
          <label>Créneau<select value={f.creneau} onChange={(e) => set('creneau', e.target.value)}>
            <option value="">—</option><option>Matin</option><option>Après-midi</option><option>Journée</option></select></label></div>
        <div className="row2">{inp('heure_intervention', 'Heure de début', { type: 'time' })}{inp('heure_fin_intervention', 'Heure de fin', { type: 'time' })}</div>
        <label>Technicien<select value={f.technicien_id} disabled={!isStaff} onChange={(e) => set('technicien_id', e.target.value)}>
          <option value="">{isStaff ? 'Non assigné' : 'Moi'}</option>
          {/* liste pas encore reçue : on garde la valeur du dossier au lieu d'afficher « Non assigné » puis de sauter */}
          {f.technicien_id && !techniciens.some((p) => p.id === f.technicien_id) && <option value={f.technicien_id} disabled>{techniciens.length ? 'Technicien inconnu' : '…'}</option>}
          {techniciens.map((p) => <option key={p.id} value={p.id}>{p.nom ?? p.id.slice(0, 6)}</option>)}</select></label>
        </>}
        {/* 11/12/2026 : l'Eurocode sert à reconnaître ce vitrage sur les factures VSF (onglet Documents / Marge) */}
        {inp('ref_pare_brise', 'Eurocode du vitrage commandé (ex. 2436AGNMV)')}
        <label className="chk"><input type="checkbox" checked={!!f.calibrage_requis} onChange={(e) => set('calibrage_requis', e.target.checked ? '1' : '')} /> Calibrage requis</label>
        {f.calibrage_requis && (
          <label>Sous-traitant de calibrage<select value={f.calibreur_id} onChange={(e) => set('calibreur_id', e.target.value)}>
            <option value="">—</option>
            {f.calibreur_id && !calibreurs.some((c) => c.id === f.calibreur_id) && <option value={f.calibreur_id} disabled>{calibreurs.length ? 'Calibreur inconnu' : '…'}</option>}
            {calibreurs.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
        )}
      </fieldset>

      <div className="form-bar">
        {err && <p className="error" role="alert">{err}</p>}
        {ok && <p className="okmsg" role="status">{ok}</p>}
        <div className="actions">
          {onCancel && <button type="button" className="btn" onClick={onCancel}>Annuler</button>}
          <button className="btn primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
        </div>
      </div>
    </form>
  )
}
