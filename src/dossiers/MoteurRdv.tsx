import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { appelerTech } from '../tech/api'
import AdresseInput, { type AdresseChoisie } from '../rdv/AdresseInput'
import { etatCreneau, libelle, type Creneau } from '../../supabase/functions/_shared/moteur-rdv'
import { OuiNon } from '../ui/Choix'
import { uploadReceivedDoc } from '../documents/docService'
import DateChamp from '../ui/DateChamp'

// Moteur de rendez-vous (09/12/2026, SQL 148) dans le dossier CRM.
// 1. la saisie note les souhaits de la cliente → 2. le calibreur répond d'abord (s'il y a un calibrage) → 3. le technicien reçoit les créneaux
// « ★ Recommandé » → 4. le CRM voit qui a dit oui et CONFIRME : rien n'est officiel avant. Pose et calibrage toujours collés.

type Ligne = Creneau & { tech_rep_at?: string | null; calib_rep_at?: string | null }
// 15/12/2026 (propriétaire) : toutes les heures de 8 h à 20 h, midi compris (avant : 8 h, matin, après-midi, 10 h, 11 h, 13 h, 15 h, 16 h)
// 16/12/2026 (propriétaire) : 8 h, 8 h 30, 9 h, 9 h 30… jusqu'à 20 h
const HEURES = Array.from({ length: 25 }, (_, i) => `${String(8 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)
const nomHeure = (h: string) => (h === '12:00' ? 'Midi' : h === '12:30' ? 'Midi et demi' : `${Number(h.slice(0, 2))} h${h.slice(3) === '30' ? ' 30' : ''}`)

// 10/12/2026 : le même bloc sert dans la saisie (c'est elle qui s'occupe des rendez-vous) via `api` (objet stable : useMemo) ; seul le CRM peut « Confirmer ».
// 15/12/2026 (appel du calibreur) : il ne veut plus de l'app. Les créneaux lui partent par WhatsApp (texte prêt), sa réponse est
// saisie ici à la main (📐 cliquable, ou « Horaire du calibreur ») ; le technicien suit. Tampon entre la fin de la pose et le calibrage.
export interface InfosRdv { tampon?: number; whatsapp?: boolean; calibreur?: { prenom: string | null; nom: string | null; entreprise: string | null; telephone: string | null } | null
  vehicule?: { marque?: string | null; modele?: string | null; plaque?: string | null; vitrage?: string | null; rdv_commune?: string | null; rdv_adresse?: string | null; rdv_souhaits?: { date: string; moment: string }[] | null } | null }
export interface ApiRdv {
  lire: (dossierId: string) => Promise<{ creneaux: Ligne[]; duree: number } & InfosRdv>
  agir: (body: Record<string, unknown>) => Promise<Record<string, unknown>>
  confirmer: boolean
  /** 16/12/2026 (SQL 163) : enregistre les dates souhaitées sur le dossier */
  souhaits?: (dossierId: string, l: { date: string; moment: string }[]) => Promise<void>
  direct?: boolean   // temps réel Supabase (CRM connecté) ; sinon relecture toutes les 20 s
  /** 15/12/2026 (SQL 158) : cession de créance signée ? (réponse commune CRM / saisie) et la cession signée est-elle déposée ? */
  cession: { lire: (dossierId: string) => Promise<{ signee: boolean | null; depose: boolean }>; repondre: (dossierId: string, v: boolean) => Promise<void>; deposer: (dossierId: string, f: File) => Promise<void>; /** 15/12/2026 : « Faire signer la cession » → message au bureau dans la messagerie du dossier */ demander: (dossierId: string, client: string) => Promise<void> }
  /** 15/12/2026 (propriétaire) : l'adresse d'intervention se demande au client AVANT les créneaux (jamais reprise de l’avis d’impôt) */
  adresse: (dossierId: string, a: AdresseChoisie) => Promise<void>
  /** 15/12/2026 : la saisie ne répond pas au calibrage (le bureau le renseigne dans le CRM) */
  calibrageParBureau?: boolean
}
export const cessionCrm: ApiRdv['cession'] = {
  lire: async (id) => {
    const [d, n] = await Promise.all([
      supabase.from('dossiers').select('cession_signee').eq('id', id).maybeSingle(),
      supabase.from('dossier_documents').select('id', { count: 'exact', head: true }).eq('dossier_id', id).eq('kind', 'cession'),
    ])
    return { signee: (d.data as { cession_signee?: boolean | null } | null)?.cession_signee ?? null, depose: (n.count ?? 0) > 0 }
  },
  repondre: async (id, v) => {
    const { error } = await supabase.from('dossiers').update({ cession_signee: v, cession_signee_at: new Date().toISOString(), cession_signee_par: 'Bureau' }).eq('id', id)
    if (error) throw new Error('Réponse non enregistrée (SQL 158 appliqué ?).')
  },
  deposer: async (id, f) => {
    await uploadReceivedDoc({ dossierId: id, file: f, kind: 'cession', source: 'autre', name: 'Cession de créance signée' })
    await supabase.from('dossiers').update({ cession_signee: true, cession_signee_at: new Date().toISOString(), cession_signee_par: 'Bureau' }).eq('id', id).or('cession_signee.is.null,cession_signee.eq.false')
  },
  demander: async (id, client) => {
    const { data: u } = await supabase.auth.getUser()
    const { error } = await supabase.from('dossier_messages').insert({ dossier_id: id, body: `✍️ Faire signer la cession de créance à ${client} (pas encore signée : le recontacter pour la signature).`, author_id: u.user?.id, pour: 'equipe' })
    if (error) throw new Error('Demande non envoyée. Réessayez.')
  },
}
const apiCrm: ApiRdv = {
  lire: async (dossierId) => {
    const [c, r, m, v] = await Promise.all([
      supabase.from('rdv_creneaux').select('*').eq('dossier_id', dossierId).is('annule_at', null).order('debut_pose'),
      supabase.from('rdv_moteur_reglages').select('*').eq('id', 1).maybeSingle(),
      supabase.from('cal_missions').select('contacts(prenom,nom,entreprise,telephone)').eq('dossier_id', dossierId).is('annule_at', null).limit(1).maybeSingle(),
      supabase.from('dossiers').select('marque,modele,plaque,vitrage,rdv_commune,rdv_adresse,rdv_souhaits').eq('id', dossierId).maybeSingle(),
    ])
    const reg = (r.data ?? {}) as { duree_pose_min?: number; tampon_calib_min?: number; calib_whatsapp?: boolean }
    return { creneaux: (c.data ?? []) as Ligne[], duree: reg.duree_pose_min ?? 90, tampon: reg.tampon_calib_min ?? 20, whatsapp: reg.calib_whatsapp ?? true,
      calibreur: ((m.data as { contacts?: InfosRdv['calibreur'] } | null)?.contacts) ?? null, vehicule: (v.data as InfosRdv['vehicule']) ?? null }
  },
  agir: (body) => appelerTech<Record<string, unknown>>(body),
  confirmer: true, direct: true, cession: cessionCrm,
  souhaits: async (id, l) => { const { error } = await supabase.from('dossiers').update({ rdv_souhaits: l.length ? l : null }).eq('id', id); if (error) throw new Error('Dates non enregistrées.') },
  adresse: async (id, x) => { const { error } = await supabase.from('dossiers').update({ rdv_adresse: x.adresse || null, rdv_lat: x.lat, rdv_lon: x.lon, rdv_code_insee: x.insee, rdv_commune: x.commune }).eq('id', id); if (error) throw new Error('Adresse non enregistrée. Réessayez.') },
}

export default function MoteurRdv({ dossier, onChange, api }: { dossier: { id: string; client_prenom?: string | null; client_nom?: string | null; rdv_adresse?: string | null; client_adresse?: string | null; calibrage_reponse?: string | null; date_intervention?: string | null; rdv_moteur_at?: string | null }; onChange: () => void; api?: ApiRdv }) {
  const [cs, setCs] = useState<Ligne[] | null>(null), [duree, setDuree] = useState(90), [infos, setInfos] = useState<InfosRdv>({})
  const [horaireCal, setHoraireCal] = useState({ date: '', heure: '' })
  const [waEnvoye, setWaEnvoye] = useState(false)   // 16/12/2026 : étape 1 faite (WhatsApp ouvert ou texte copié)
  const [fixe, setFixe] = useState({ date: '', heure: '12:00' }), [calFixe, setCalFixe] = useState<string | null>(null)
  const [souhaits, setSouhaits] = useState([{ date: '', moment: '09:00' }, { date: '', moment: '09:00' }, { date: '', moment: '14:00' }])
  // 16/12/2026 (propriétaire) : les dates choisies sont ENREGISTRÉES sur le dossier (on sort, on revient : elles sont là), saisie et CRM pareil
  const souhaitsCharges = useRef(false), souhaitsTouches = useRef(false)
  const [enreg, setEnreg] = useState<'' | 'encours' | 'ok' | 'erreur'>('')
  const changerSouhaits = (f: (l: { date: string; moment: string }[]) => { date: string; moment: string }[]) => { souhaitsTouches.current = true; setSouhaits(f) }
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [ajout, setAjout] = useState({ date: '', heure: '09:00' })
  // 15/12/2026 (demande du propriétaire) : AVANT de programmer la pose (suggestions ou horaire fixe), on demande si la cession de créance
  // est signée. Réponse rangée dans le dossier (SQL 158), commune au CRM et à la saisie. Signée → on demande de l'importer (pas bloquant).
  const [cession, setCession] = useState<'oui' | 'non' | null>(null), [cessionDeposee, setCessionDeposee] = useState(true), [cessionBusy, setCessionBusy] = useState(false)
  const a = api ?? apiCrm
  const lireCession = useCallback(async () => {
    const r = await a.cession.lire(dossier.id).catch(() => null)
    if (r) { setCession(r.signee == null ? null : r.signee ? 'oui' : 'non'); setCessionDeposee(r.depose) }
  }, [dossier.id, a])
  useEffect(() => { const f = () => void lireCession(); window.addEventListener('cession-maj', f); return () => window.removeEventListener('cession-maj', f) }, [lireCession])   // 15/12/2026 : réponse donnée depuis « Prendre rendez-vous »
  useEffect(() => { void lireCession() }, [lireCession])
  async function repondreCession(v: 'oui' | 'non') {
    const avant = cession; setCession(v); setMsg(null)
    try { await a.cession.repondre(dossier.id, v === 'oui'); await lireCession(); window.dispatchEvent(new Event('cession-maj')) } catch (e) { setCession(avant); setMsg({ ok: false, t: (e as Error).message }) }
  }
  const [demandee, setDemandee] = useState(false)
  // 15/12/2026 : adresse d'intervention confirmée avec le client pendant cet appel (pas reprise de l’avis d’impôt)
  const cleAdr = `adr-ok:${dossier.id}`
  const [adrOk, setAdrOk] = useState(() => { try { return sessionStorage.getItem(cleAdr) === '1' } catch { return false } })
  const [adr, setAdr] = useState<AdresseChoisie | null>(null)
  const [adrBusy, setAdrBusy] = useState(false)
  async function validerAdresse() {
    const x = adr ?? (dossier.rdv_adresse ? { adresse: dossier.rdv_adresse, lat: null, lon: null, insee: null, commune: null, codePostal: null } : null)
    if (!x?.adresse.trim()) return
    setAdrBusy(true); setMsg(null)
    try { if (adr) await a.adresse(dossier.id, adr); setAdrOk(true); try { sessionStorage.setItem(cleAdr, '1') } catch { /* rien */ } onChange(); window.dispatchEvent(new Event('cession-maj')) }
    catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setAdrBusy(false)
  }
  async function demanderSignature() {
    setCessionBusy(true); setMsg(null)
    const d = dossier as { client_prenom?: string | null; client_nom?: string | null }
    try { await a.cession.demander(dossier.id, [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || 'ce client'); setDemandee(true); setMsg({ ok: true, t: 'Demande envoyée au bureau (messagerie du dossier) : il recontacte le client pour la signature.' }) }
    catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setCessionBusy(false)
  }
  async function deposerCession(f: File | undefined) {
    if (!f) return
    setCessionBusy(true); setMsg(null)
    try { await a.cession.deposer(dossier.id, f); setMsg({ ok: true, t: 'Cession de créance signée enregistrée dans les documents du dossier.' }); await lireCession() } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setCessionBusy(false)
  }
  const lire = useCallback(async () => {
    const r = await a.lire(dossier.id).catch(() => null)
    if (r) {
      setCs(r.creneaux); setDuree(r.duree); setInfos({ tampon: r.tampon, whatsapp: r.whatsapp, calibreur: r.calibreur, vehicule: r.vehicule })
      // 16/12/2026 : on reprend les dates déjà enregistrées (une seule fois, sans écraser ce qu'on est en train de taper)
      const l = r.vehicule?.rdv_souhaits
      if (!souhaitsCharges.current) { souhaitsCharges.current = true; if (l?.length) setSouhaits(l.length >= 2 ? l : [...l, { date: '', moment: '14:00' }]) }
    }
  }, [dossier.id, a])
  useEffect(() => { void lire() }, [lire])
  useEffect(() => {
    if (!souhaitsTouches.current || !a.souhaits) return
    const l = souhaits.filter((x) => x.date)
    setEnreg('encours')
    const t = setTimeout(() => { a.souhaits!(dossier.id, l).then(() => setEnreg('ok'), () => setEnreg('erreur')) }, 700)
    return () => clearTimeout(t)
  }, [souhaits, a, dossier.id])
  useEffect(() => {
    if (!a.direct) { const t = setInterval(() => { if (!document.hidden) void lire() }, 20_000); return () => clearInterval(t) }
    const ch = supabase.channel(`rdv-${dossier.id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'rdv_creneaux', filter: `dossier_id=eq.${dossier.id}` }, () => void lire()).subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [dossier.id, lire])
  async function faire(cle: string, body: Record<string, unknown>, ok: (r: Record<string, unknown>) => string) {
    setBusy(cle); setMsg(null)
    try { const r = await a.agir(body); setMsg({ ok: true, t: ok(r) }); await lire(); onChange() } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy('')
  }
  const calib = dossier.calibrage_reponse === 'oui'
  const ouverts = (cs ?? []).filter((c) => !c.confirme_at)
  const confirme = (cs ?? []).find((c) => c.confirme_at)
  const aujourdhui = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
  const tampon = infos.tampon ?? 20, parWhatsapp = calib && infos.whatsapp !== false
  // créneaux à proposer au calibreur : sans sa réponse, pas refusés par la cliente ni le technicien
  const aProposer = ouverts.filter((c) => c.calibrage && c.calib_ok == null && c.client_ok !== false && c.tech_ok !== false && c.debut_calib)
  const waCal = (texte: string) => lienWhatsapp(infos.calibreur?.telephone, texte)

  return (
    <div id="bloc-rdv" className="calib-q moteur" role="group" aria-label="Rendez-vous">
      <b>📅 Rendez-vous {calib ? `(pose puis calibrage, ${tampon} min après la fin de la pose)` : '(pose)'}</b>
      {/* 16/12/2026 (propriétaire) : TOUJOURS en premier, avant la cession, le calibrage et les créneaux : l'adresse d'intervention avec son code postal */}
      {!confirme && !dossier.date_intervention && !ouverts.length && !adrOk && <div className="moteur-adresse">
        <b>📍 1ʳᵉ question : où se fait l’intervention ?</b>
        <small className="muted">Demandez l’adresse au client (domicile, travail, parking…). Pas forcément celle de l’avis d’impôt.</small>
        <AdresseInput value={adr?.adresse ?? dossier.rdv_adresse ?? ''} geo={!!(adr?.lat && adr?.lon)} onChange={setAdr} />
        {dossier.rdv_adresse && dossier.client_adresse && dossier.rdv_adresse.trim() === dossier.client_adresse.trim() && !adr && <small className="error">C’est l’adresse de l’avis d’impôt : vérifiez avec le client.</small>}
        {(adr?.adresse ?? dossier.rdv_adresse ?? '').trim() && !aCodePostal(adr?.adresse ?? dossier.rdv_adresse ?? '', adr?.codePostal) && <small className="error">Il manque le code postal : demandez-le au client.</small>}
        <div><button type="button" className="btn primary small" disabled={adrBusy || !aCodePostal(adr?.adresse ?? dossier.rdv_adresse ?? '', adr?.codePostal)} onClick={() => void validerAdresse()}>{adrBusy ? 'Enregistrement…' : '✅ C’est la bonne adresse'}</button></div>
      </div>}
      {!dossier.calibrage_reponse && (adrOk || !!dossier.date_intervention) && <small className="error">{a.calibrageParBureau ? 'En attente du bureau : il indique dans le CRM s’il y a un calibrage. Les créneaux se proposent ensuite.' : 'Répondez d’abord en haut du dossier : « Ce dossier nécessite-t-il un calibrage ? »'}</small>}
      {confirme && <small className="ok">✅ <b>Confirmé</b> : {libelle(confirme)}</small>}
      {confirme && confirme.calibrage && parWhatsapp && <div className="tech-crm-ligne">
        <a className="btn small" href={waCal(texteConfirmationCalib(confirme, infos))} target="_blank" rel="noreferrer">📲 Confirmer au calibreur (WhatsApp)</a>
        <button type="button" className="btn ghost small" onClick={() => void copier(texteConfirmationCalib(confirme, infos), setMsg)}>Copier le texte</button>
      </div>}

      {/* 16/12/2026 (propriétaire) : importer la cession signée, c'est le CRM (bouton d'import) ; la saisie ne l'importe pas */}
      {cession === 'oui' && !cessionDeposee && !a.confirmer && <small className="muted">✍️ Cession signée : le bureau l’importera dans le CRM.</small>}
      {cession === 'oui' && !cessionDeposee && a.confirmer && <div className="moteur-cession-depot" role="status">
        <span>📎 Cession signée : <b>importez-la dans le dossier</b> (PDF ou photo). Pas bloquant, mais à faire pour ne rien oublier.</span>
        <label className="btn small">{cessionBusy ? 'Envoi…' : 'Importer la cession signée'}
          <input type="file" accept="application/pdf,image/jpeg,image/png" hidden disabled={cessionBusy} onChange={(e) => { void deposerCession(e.target.files?.[0]); e.target.value = '' }} /></label>
      </div>}
      {!confirme && adrOk && dossier.calibrage_reponse && !dossier.date_intervention && !ouverts.length && <div className="moteur-cession">
        <b>✍️ La cession de créance est-elle signée ?</b>
        <OuiNon label="La cession de créance est-elle signée ?" valeur={cession} onChange={(v) => void repondreCession(v as 'oui' | 'non')} />
        {cession == null && <small className="muted">Répondez avant de programmer la pose.</small>}
      </div>}
      {/* 15/12/2026 (propriétaire) : « Non » ne bloque plus. On propose quand même les créneaux, on dit au client qu'il sera recontacté
          pour signer, et un bouton prévient le bureau (messagerie du dossier) qui s'occupe de la signature. */}
      {cession === 'non' && !confirme && <div className="moteur-cession-non" role="status">
        <span>✍️ <b>Cession pas encore signée.</b> Dites au client : <i>« Vous serez recontacté pour signer la cession de créance. »</i> Les créneaux se proposent quand même.</span>
        <button type="button" className="btn small" disabled={cessionBusy || demandee} onClick={() => void demanderSignature()}>{demandee ? '✓ Bureau prévenu' : '📨 Demander au bureau de la faire signer'}</button>
      </div>}
      {!confirme && dossier.calibrage_reponse && !dossier.date_intervention && (ouverts.length > 0 || (cession != null && adrOk)) && <>
        {!ouverts.length && <>
          <small className="muted">Souhaits de la cliente (2 ou 3), notés au téléphone. {calib ? (parWhatsapp ? 'Ensuite, proposez les créneaux au calibreur par WhatsApp et notez sa réponse ici : le technicien suit.' : 'Le calibreur sera consulté en premier, puis le technicien.') : 'Le technicien sera consulté.'} Durée de pose : {duree} min{calib ? `, le calibreur arrive ${tampon} min après la fin.` : '.'}</small>
          {souhaits.map((s, i) => <div key={i} className="tech-crm-ligne moteur-souhait">
            <DateChamp min={aujourdhui} value={s.date} aria-label={`Souhait ${i + 1} : jour`} onChange={(v) => changerSouhaits((l) => l.map((x, j) => (j === i ? { ...x, date: v } : x)))} />
            <select value={s.moment} aria-label={`Souhait ${i + 1} : moment`} onChange={(e) => changerSouhaits((l) => l.map((x, j) => (j === i ? { ...x, moment: e.target.value } : x)))}>
              {HEURES.map((h) => <option key={h} value={h}>{nomHeure(h)}</option>)}
            </select>
            {souhaits.length > 1 && <button type="button" className="btn ghost small" aria-label={`Retirer le souhait ${i + 1}`} onClick={() => changerSouhaits((l) => l.filter((_, j) => j !== i))}>✕</button>}
          </div>)}
          <div className="tech-crm-ligne moteur-souhaits-pied">
            {souhaits.length < 12 && <button type="button" className="btn ghost small" onClick={() => changerSouhaits((l) => [...l, { date: '', moment: '09:00' }])}>＋ Ajouter une date</button>}
            <small className={enreg === 'erreur' ? 'error' : 'muted'} role="status">{enreg === 'encours' ? 'Enregistrement…' : enreg === 'ok' ? '✓ Dates enregistrées sur le dossier' : enreg === 'erreur' ? 'Dates non enregistrées : réessayez.' : souhaits.some((x) => x.date) ? '✓ Dates enregistrées' : ''}</small>
          </div>
          {/* 15/12/2026 (propriétaire) : dossier avec calibrage → on envoie D'ABORD les dates au calibreur par WhatsApp (texte prêt),
              on note son horaire, puis le technicien suit. « Lancer la recherche » reste possible ensuite. */}
          {/* 16/12/2026 (propriétaire : « mieux expliqué ») : deux étapes nettes, numérotées. ① on envoie, ② on note SA réponse
              (un clic sur la date qu'il a choisie, ou un autre horaire). L'étape 2 s'allume une fois le message envoyé. */}
          {calib && parWhatsapp && (() => {
            const cs0 = souhaits.filter((x) => x.date).map((x) => ({ debut_calib: new Date(new Date(`${x.date}T${x.moment}:00`).getTime() + (duree + tampon) * 60_000).toISOString() }))
            const texte = cs0.length ? texteCreneauxCalib(cs0, infos) : ''
            const choisir = (iso: string) => { const d = new Date(iso); setHoraireCal({ date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d), heure: new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(d) }) }
            const choisi = (iso: string) => { const d = new Date(iso); return horaireCal.date === new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d) && horaireCal.heure === new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(d) }
            return <div className="wa-etapes">
              <div className={`wa-etape${waEnvoye ? ' fait' : ' active'}`}>
                <div className="wa-etape-n">{waEnvoye ? '✓' : '1'}</div>
                <div className="wa-etape-c">
                  <b>Envoyer les dates au calibreur</b>
                  <small>WhatsApp s’ouvre avec le message déjà écrit. Choisissez le calibreur (ou le groupe), puis appuyez sur Envoyer.</small>
                  {cs0.length ? <>
                    <pre className="wa-apercu">{texte}</pre>
                    <div className="tech-crm-ligne">
                      <a className="btn primary small" href={waCal(texte)} target="_blank" rel="noreferrer" onClick={() => setWaEnvoye(true)}>📲 Ouvrir WhatsApp avec ce message</a>
                      <button type="button" className="btn ghost small" onClick={() => { void copier(texte, setMsg); setWaEnvoye(true) }}>Copier le texte</button>
                    </div>
                  </> : <small className="muted">Ajoutez d’abord au moins un jour souhaité par la cliente (ci-dessus) : le message se prépare tout seul.</small>}
                </div>
              </div>
              <div className={`wa-etape${waEnvoye ? ' active' : ''}`}>
                <div className="wa-etape-n">2</div>
                <div className="wa-etape-c">
                  <b>Noter la réponse du calibreur</b>
                  <small>Quand il répond sur WhatsApp, touchez la date qu’il a choisie. S’il propose autre chose, saisissez son horaire.</small>
                  {cs0.length > 0 && <div className="wa-choix">
                    {cs0.map((c) => <button key={c.debut_calib} type="button" className={`wa-choix-b${choisi(c.debut_calib) ? ' actif' : ''}`} onClick={() => choisir(c.debut_calib)}>📐 {hParis(c.debut_calib)}</button>)}
                  </div>}
                  <div className="tech-crm-ligne wa-autre">
                    <span className="muted small">Autre horaire :</span>
                    <DateChamp min={aujourdhui} value={horaireCal.date} aria-label="Horaire choisi par le calibreur : jour" onChange={(v) => setHoraireCal({ ...horaireCal, date: v })} />
                    <input type="time" step={300} value={horaireCal.heure} aria-label="Horaire du calibreur : heure d’arrivée" onChange={(e) => setHoraireCal({ ...horaireCal, heure: e.target.value })} />
                  </div>
                  <button type="button" className="btn primary wa-valider" disabled={!!busy || !horaireCal.date || !horaireCal.heure}
                    onClick={() => void faire('hc', { action: 'crm_rdv_ajouter', dossier: dossier.id, date: horaireCal.date, heure_calib: horaireCal.heure, client: true }, () => { setHoraireCal({ date: '', heure: '' }); return 'Horaire du calibreur noté : la pose est calée avant, le technicien est interrogé.' })}>
                    {busy === 'hc' ? 'Envoi…' : horaireCal.date && horaireCal.heure ? `✅ Le calibreur vient le ${new Date(`${horaireCal.date}T12:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })} à ${horaireCal.heure.replace(':', ' h ')} · interroger le technicien` : 'Choisissez la réponse du calibreur'}</button>
                  <small className="muted">La pose est placée pour finir {tampon} min avant l’arrivée du calibreur.</small>
                </div>
              </div>
            </div>
          })()}
          <button type="button" className={calib && parWhatsapp ? 'btn ghost small' : 'btn primary'} disabled={!!busy || !souhaits.some((s) => s.date)} onClick={() => void faire('lancer', { action: 'crm_rdv_lancer', dossier: dossier.id, souhaits: souhaits.filter((s) => s.date) },
            (r) => r.calibrage ? (parWhatsapp ? 'Créneaux notés : envoyez-les maintenant au calibreur par WhatsApp (bouton ci-dessous).' : 'Recherche lancée : le calibreur est interrogé en premier (notification + e-mail), puis le technicien.') : 'Recherche lancée : le technicien est interrogé (notification + e-mail).')}>
            {busy === 'lancer' ? 'Envoi…' : calib && parWhatsapp ? '🔎 Ou : lancer la recherche sans attendre le calibreur' : '🔎 Lancer la recherche'}</button>
        </>}

        {ouverts.length > 0 && <>
          {/* 15/12/2026 (propriétaire : « pas beau ») : une carte nette par créneau : date à gauche, horaires, qui a dit oui EN TOUTES LETTRES,
              une seule action claire (Confirmer quand tout le monde est d'accord, sinon « En attente de … »), « Retirer » discret. */}
          <div className="moteur-liste">
            {ouverts.map((c) => {
              const e = etatCreneau(c)
              const d0 = new Date(c.debut_pose)
              const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', ...o }).format(d0)
              const hm = (d: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false }).format(d).replace(':', ' h ')
              const fin = new Date(d0.getTime() + c.duree_pose_min * 60_000)
              const NOM = { client: 'la cliente', tech: 'le technicien', calib: 'le calibreur' } as const
              const attente = e.refuse ? `Refusé par ${e.refusePar.map((x) => NOM[x]).join(' et ')}` : `En attente : ${e.manquent.map((x) => NOM[x]).join(', ')}`
              const etat = (v: boolean | null | undefined, demande?: string | null) => (v === true ? { t: 'd’accord', k: 'oui' } : v === false ? { t: 'refuse', k: 'non' } : demande ? { t: 'en attente', k: 'att' } : { t: 'pas encore demandé', k: 'rien' })
              const cl = etat(c.client_ok), te = etat(c.tech_ok, c.tech_demande_at), ca = etat(c.calib_ok, c.calib_demande_at)
              return <div key={c.id} className={`mc${e.accord ? ' accord' : e.refuse ? ' refuse' : ''}`}>
                <div className="mc-date"><span>{f({ weekday: 'short' }).replace('.', '')}</span><b>{f({ day: 'numeric' })}</b><span>{f({ month: 'short' }).replace('.', '')}</span></div>
                <div className="mc-corps">
                  <div className="mc-heure"><b>{hm(d0)} → {hm(fin)}</b>{c.calibrage && c.debut_calib && <span className="mc-calib">calibrage {hm(new Date(c.debut_calib))}</span>}</div>
                  <span className="mc-src">{c.source === 'client' ? 'Souhait de la cliente' : c.source === 'calibreur' ? 'Proposé par le calibreur' : c.source === 'technicien' ? 'Proposé par le technicien' : 'Ajouté par le bureau'}</span>
                  <div className="mc-qui">
                    <button type="button" className={`mc-p ${cl.k}`} title="Cliquer pour changer la réponse de la cliente" disabled={!!busy}
                      onClick={() => void faire(`cl-${c.id}`, { action: 'crm_rdv_client', creneau: c.id, ok: c.client_ok === true ? false : true }, () => 'Réponse de la cliente enregistrée.')}>Cliente · {cl.t}</button>
                    <span className={`mc-p ${te.k}`}>Technicien · {te.t}</span>
                    {c.calibrage && (parWhatsapp
                      ? <button type="button" className={`mc-p ${ca.k}`} title="Réponse du calibreur sur WhatsApp : cliquer pour changer (d’accord → refuse → sans réponse)" disabled={!!busy}
                          onClick={() => void faire(`ca-${c.id}`, { action: 'crm_rdv_calib', creneau: c.id, ok: c.calib_ok === true ? false : c.calib_ok === false ? null : true }, () => c.calib_ok == null ? 'Calibreur d’accord : le technicien est interrogé.' : 'Réponse du calibreur enregistrée.')}>Calibreur · {ca.t}</button>
                      : <span className={`mc-p ${ca.k}`}>Calibreur · {ca.t}</span>)}
                  </div>
                </div>
                <div className="mc-act">
                  {e.accord
                    ? (a.confirmer
                      ? <button type="button" className="btn primary small" disabled={!!busy} onClick={() => void faire(`ok-${c.id}`, { action: 'crm_rdv_confirmer', creneau: c.id }, (r) => `Rendez-vous CONFIRMÉ : ${String(r.quand)}. Technicien${c.calibrage ? ' et calibreur' : ''} prévenus.`)}>{busy === `ok-${c.id}` ? '…' : '✅ Confirmer'}</button>
                      : <span className="mc-ok">Tout le monde est d’accord · le bureau confirme</span>)
                    : <span className="mc-attente">{attente}</span>}
                  <button type="button" className="mc-retirer" disabled={!!busy} title="Retirer ce créneau" onClick={() => void faire(`x-${c.id}`, { action: 'crm_rdv_annuler', creneau: c.id }, () => 'Créneau retiré.')}>Retirer</button>
                </div>
              </div>
            })}
          </div>
          <small className="muted">Rien n’est officiel avant « Confirmer ». Touchez « Cliente » {parWhatsapp && calib ? 'ou « Calibreur » ' : ''}pour noter sa réponse.</small>
          {parWhatsapp && <div className="moteur-wa">
            <b>📐 Calibreur{infos.calibreur ? ` : ${[infos.calibreur.entreprise, [infos.calibreur.prenom, infos.calibreur.nom].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}` : ''} (WhatsApp)</b>
            {aProposer.length > 0
              ? <div className="tech-crm-ligne">
                  <a className="btn primary small" href={waCal(texteCreneauxCalib(aProposer, infos))} target="_blank" rel="noreferrer">📲 Proposer {aProposer.length > 1 ? `les ${aProposer.length} créneaux` : 'le créneau'} au calibreur</a>
                  <button type="button" className="btn ghost small" onClick={() => void copier(texteCreneauxCalib(aProposer, infos), setMsg)}>Copier le texte</button>
                </div>
              : <small className="muted">Aucun créneau en attente de sa réponse.</small>}
            <small className="muted">Sa réponse : touchez 📐 sur le créneau (✅ d’accord, ❌ non). S’il donne un autre horaire, notez-le ici : la pose est calculée pour finir {tampon} min avant.</small>
            <b className="small">📐 Horaire choisi par le calibreur</b>
            <div className="tech-crm-ligne moteur-souhait">
              <DateChamp min={aujourdhui} value={horaireCal.date} aria-label="Horaire choisi par le calibreur : jour" onChange={(v) => setHoraireCal({ ...horaireCal, date: v })} />
              <input type="time" step={300} value={horaireCal.heure} aria-label="Horaire du calibreur : heure d’arrivée" onChange={(e) => setHoraireCal({ ...horaireCal, heure: e.target.value })} />
              <button type="button" className="btn small" disabled={!!busy || !horaireCal.date || !horaireCal.heure}
                onClick={() => void faire('hc', { action: 'crm_rdv_ajouter', dossier: dossier.id, date: horaireCal.date, heure_calib: horaireCal.heure, client: true }, () => { setHoraireCal({ date: '', heure: '' }); return 'Horaire du calibreur noté : le technicien est interrogé sur la pose correspondante.' })}>
                {busy === 'hc' ? '…' : '✅ Valider cet horaire'}</button>
            </div>
          </div>}
          <div className="tech-crm-ligne">
            <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => void faire('rel', { action: 'crm_rdv_relancer', dossier: dossier.id }, () => parWhatsapp ? 'Relance envoyée au technicien s’il n’a pas répondu (le calibreur : par WhatsApp).' : 'Relance envoyée à ceux qui n’ont pas répondu.')}>🔔 Relancer</button>
          </div>
        </>}

        {(ouverts.length > 0 || dossier.rdv_moteur_at) && <div className="moteur-ajout"><span className="muted small">Autre créneau (cliente d’accord)</span><div className="tech-crm-ligne moteur-souhait">
          <DateChamp min={aujourdhui} value={ajout.date} aria-label="Autre créneau : jour" onChange={(v) => setAjout({ ...ajout, date: v })} />
          <input type="time" step={900} value={ajout.heure} aria-label="Autre créneau : heure de pose" onChange={(e) => setAjout({ ...ajout, heure: e.target.value })} />
          <button type="button" className="btn ghost small" disabled={!!busy || !ajout.date} onClick={() => void faire('aj', { action: 'crm_rdv_ajouter', dossier: dossier.id, date: ajout.date, heure: ajout.heure, client: true }, () => 'Créneau ajouté (cliente d’accord) : les autres sont interrogés.')}>＋ Ajouter ce créneau</button>
        </div></div>}
      </>}
      {/* 15/12/2026 (propriétaire) : l'un ou l'autre. La cliente impose son jour et son heure → rendez-vous définitif tout de suite :
          technicien prévenu, cliente prévenue (SMS + e-mail de confirmation, automatique), au CRM. Avec calibrage : heure du calibreur = fin de pose + tampon. */}
      {!confirme && dossier.calibrage_reponse && !dossier.date_intervention && (ouverts.length > 0 || (cession != null && adrOk)) && <div className="moteur-fixe">
        <b>📌 Horaire fixe <span className="muted small">(la cliente impose son heure)</span></b>
        <div className="tech-crm-ligne moteur-souhait">
          <DateChamp min={aujourdhui} value={fixe.date} aria-label="Horaire fixe : jour" onChange={(v) => setFixe({ ...fixe, date: v })} />
          <select value={fixe.heure} aria-label="Horaire fixe : heure de pose" onChange={(e) => setFixe({ ...fixe, heure: e.target.value })}>
            {HEURES.map((h) => <option key={h} value={h}>{nomHeure(h)}</option>)}
          </select>
          {/* 15/12/2026 (propriétaire) : c'est le CRM qui rend le rendez-vous officiel. Dans la saisie, l'horaire de la cliente devient un créneau
              « cliente d'accord » : le technicien est interrogé, puis le bureau confirme dans le CRM. */}
          {a.confirmer ? <button type="button" className="btn primary small" disabled={!!busy || !fixe.date}
            onClick={() => { if (confirm(`Fixer DÉFINITIVEMENT la pose le ${new Date(`${fixe.date}T12:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} à ${nomHeure(fixe.heure).toLowerCase()} ? Le technicien et la cliente sont prévenus.`)) void faire('fixe', { action: 'crm_rdv_fixer', dossier: dossier.id, date: fixe.date, heure: fixe.heure },
              (r) => { setCalFixe(typeof r.calib === 'string' ? r.calib : null); return `Rendez-vous FIXÉ : ${String(r.quand)}. Technicien prévenu ; la cliente reçoit la confirmation (SMS + e-mail).${r.calib ? ' Prévenez le calibreur ci-dessous.' : ''}` }) }}>
            {busy === 'fixe' ? '…' : '✅ Fixer ce rendez-vous'}</button> : <button type="button" className="btn primary small" disabled={!!busy || !fixe.date}
            onClick={() => void faire('fixe', { action: 'crm_rdv_ajouter', dossier: dossier.id, date: fixe.date, heure: fixe.heure },
              () => 'Horaire de la cliente noté (cliente d’accord). Le technicien est interrogé ; le bureau confirme ensuite dans le CRM.')}>
            {busy === 'fixe' ? '…' : '📌 Proposer cet horaire au bureau'}</button>}
        </div>
        <small className="muted">{a.confirmer ? 'Rendez-vous définitif tout de suite, sans attendre les réponses.' : 'La confirmation finale se fait dans le CRM.'}{calib ? ` Le calibreur arrive ${tampon} min après la fin de la pose (${duree} min).` : ''}</small>
      </div>}
      {calFixe && <div className="tech-crm-ligne">
        <a className="btn small" href={waCal(texteConfirmationCalib({ debut_calib: calFixe }, infos))} target="_blank" rel="noreferrer">📲 Prévenir le calibreur (WhatsApp)</a>
        <button type="button" className="btn ghost small" onClick={() => void copier(texteConfirmationCalib({ debut_calib: calFixe }, infos), setMsg)}>Copier le texte</button>
      </div>}
      {msg && <small className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</small>}
    </div>
  )
}

// ---- 15/12/2026 : textes WhatsApp pour le calibreur (jamais l'heure de la pose ni le nom du technicien : seulement SON calibrage)
const hParis = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', ' h ')
const vehiculeTxt = (i: InfosRdv) => { const v = i.vehicule; return v ? [[v.marque, v.modele].filter(Boolean).join(' '), v.plaque ? `(${v.plaque})` : ''].filter(Boolean).join(' ') : '' }
/** 16/12/2026 (propriétaire) : l'adresse COMPLÈTE de l'intervention (rue, code postal, ville) dans les textes à copier */
/** 16/12/2026 : une adresse d'intervention n'est valable qu'avec son code postal */
export function aCodePostal(adresse: string, cp?: string | null): boolean { return !!(cp && /^\d{5}$/.test(cp)) || /\b\d{5}\b/.test(adresse) }
export function adresseComplete(v: InfosRdv['vehicule']): string {
  const a = (v?.rdv_adresse ?? '').trim(), c = (v?.rdv_commune ?? '').trim()
  if (!a) return c
  return c && !a.toLowerCase().includes(c.toLowerCase()) ? `${a}, ${c}` : a
}
export function texteCreneauxCalib(cs: Pick<Creneau, 'debut_calib'>[], i: InfosRdv): string {
  const v = i.vehicule, veh = vehiculeTxt(i)
  return [`Bonjour${i.calibreur?.prenom ? ` ${i.calibreur.prenom}` : ''},`,
    `Calibrage à prévoir${veh ? ` : ${veh}` : ''}.`,
    adresseComplete(v) ? `Adresse : ${adresseComplete(v)}` : '',
    cs.length > 1 ? 'Créneaux possibles :' : 'Créneau possible :',
    // 16/12/2026 : pas de vrais boutons possibles dans un texte WhatsApp copié → choix numérotés, réponse d'un seul chiffre
    ...cs.map((c, n) => `${n + 1}️⃣ ${hParis(c.debut_calib!)}`),
    cs.length > 1 ? `👉 Répondez juste ${cs.map((_, n) => n + 1).join(', ').replace(/, (\d+)$/, ' ou $1')}. Sinon, donnez-moi votre horaire.` : '👉 Répondez juste OK. Sinon, donnez-moi votre horaire.',
    'Merci, Eco Habitat'].filter(Boolean).join('\n')
}
export function texteConfirmationCalib(c: Pick<Creneau, 'debut_calib'>, i: InfosRdv): string {
  const v = i.vehicule, veh = vehiculeTxt(i)
  return [`Bonjour${i.calibreur?.prenom ? ` ${i.calibreur.prenom}` : ''},`,
    `C’est confirmé : calibrage ${c.debut_calib ? hParis(c.debut_calib) : ''}${veh ? `, ${veh}` : ''}.`,
    adresseComplete(v) ? `Adresse : ${adresseComplete(v)}` : '',
    'Merci, Eco Habitat'].filter(Boolean).join('\n')
}
/** Lien WhatsApp (numéro français → 33…) ; sans numéro, WhatsApp demande à qui envoyer */
export function lienWhatsapp(tel: string | null | undefined, texte: string): string {
  let n = (tel ?? '').replace(/[^\d+]/g, '').replace(/^\+/, '').replace(/^00/, '')
  if (/^0\d{9}$/.test(n)) n = `33${n.slice(1)}`
  return `https://wa.me/${/^\d{8,15}$/.test(n) ? n : ''}?text=${encodeURIComponent(texte)}`
}
async function copier(t: string, setMsg: (m: { ok: boolean; t: string }) => void) {
  try { await navigator.clipboard.writeText(t) } catch { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove() }
  setMsg({ ok: true, t: 'Texte copié : collez-le dans WhatsApp.' })
}
