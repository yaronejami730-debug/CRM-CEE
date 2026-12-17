import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { canalEcrit } from '../lib/ecrit'
import { useAuth } from '../lib/auth'
import { ecrire } from '../offline/ecrire'
import { notifyPush } from '../dispatch/api'
import Lecteur from '../ui/Lecteur'
import { ChoixPour, EtatProgramme, etiquettePour, Programmer, type Pour, type Present, type Programme } from './Destinataire'
import { destinataires, etatMessage, pourValide, validerEnvoi } from '../../supabase/functions/_shared/messages-programmes'
import { uuid } from '../lib/uuid'

// Messagerie interne du dossier (21/11/2026, SQL 73) : bureau, technicien affecté et calibreur du dossier, et la personne du lien /saisie
// (SQL 79, messages « Lien de saisie », affichés à gauche). Jamais le client.
// Relue toutes les 15 s quand l'écran est visible ; un message écrit hors ligne part dès le retour du réseau.
// Quand le bureau écrit, le technicien et le calibreur reçoivent une notification sur leur téléphone (sans le texte).
const fmtJ = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long' }), fmtH = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })
const jourMsg = (iso: string) => { const j = fmtJ.format(new Date(iso)); return j === fmtJ.format(new Date()) ? 'Aujourd’hui' : j === fmtJ.format(new Date(Date.now() - 86400_000)) ? 'Hier' : j }
const heureMsg = (iso: string) => fmtH.format(new Date(iso))
export interface Message { id: number; dossier_id: string; /** vide : message venu du lien de saisie (SQL 79) */ author_id: string | null; author_nom: string | null; author_role: string | null; body: string; created_at: string; /** enregistrement d'un appel Ringover (SQL 86) */ audio?: string | null ; /** message vocal (SQL 98) : chemin dans le bucket dossier-docs */ vocal?: string | null; /** à qui (SQL 112) */ pour?: string | null
  /** 10/12/2026 (SQL 155) : message programmé (heure d'envoi voulue), parti à, annulé à / par */ envoyer_at?: string | null; envoye_at?: string | null; annule_at?: string | null; annule_par?: string | null }
const ROLE: Record<string, string> = { reseauglace: 'Réseau Glace', saisie: 'Saisie', appel: 'Appel', admin: 'Bureau', operateur: 'Bureau', technicien: 'Technicien', technicien_app: 'Technicien', calibreur: 'Calibreur' }

/** Nombre de messages non lus (écrits par les autres) sur un dossier, relu toutes les 30 s. null : inconnu (hors ligne, SQL 73 absent). */
export function useNonLus(dossierId: string, tick = 0): number | null {
  const [n, setN] = useState<number | null>(null)
  useEffect(() => {
    let vivant = true
    const lire = async () => {
      const { data, error } = await supabase.rpc('messages_non_lus')
      if (vivant && !error) setN(((data ?? []) as { dossier_id: string; n: number }[]).find((x) => x.dossier_id === dossierId)?.n ?? 0)
    }
    void lire(); const t = setInterval(() => { if (!document.hidden) void lire() }, 30_000)
    return () => { vivant = false; clearInterval(t) }
  }, [dossierId, tick])
  return n
}

/** Lecture d'un message vocal : téléchargé à la demande (bucket privé), joué depuis la mémoire du navigateur */
function Vocal({ path }: { path: string }) {
  const [url, setUrl] = useState(''), [err, setErr] = useState(false)
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  if (url) return <Lecteur src={url} autoPlay label="Message vocal" />
  return <button type="button" className="wa-vocal" onClick={async () => {
    const { data, error } = await supabase.storage.from('dossier-docs').download(path)
    if (error || !data) setErr(true); else setUrl(URL.createObjectURL(data))
  }}>▶︎ {err ? 'Indisponible' : 'Écouter le vocal'}</button>
}

/** Enregistrement d'un vocal (comme WhatsApp : un appui pour commencer, un pour envoyer) */
function useMicro(onFini: (b: Blob, ext: string) => void) {
  const rec = useRef<MediaRecorder | null>(null), morceaux = useRef<Blob[]>([]), debut = useRef(0)
  const [actif, setActif] = useState(false), [secondes, setSecondes] = useState(0)
  useEffect(() => { if (!actif) return; const t = setInterval(() => setSecondes(Math.round((Date.now() - debut.current) / 1000)), 500); return () => clearInterval(t) }, [actif])
  async function demarrer() {
    const flux = await navigator.mediaDevices.getUserMedia({ audio: true })
    // 26/11/2026 : MP4/AAC d'abord (lisible partout, y compris iPhone), WebM seulement si le navigateur ne sait pas faire mieux
    const type = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t)) ?? ''
    const r = new MediaRecorder(flux, type ? { mimeType: type } : undefined)
    morceaux.current = []
    r.ondataavailable = (e) => { if (e.data.size) morceaux.current.push(e.data) }
    r.onstop = () => {
      flux.getTracks().forEach((t) => t.stop())
      const mime = r.mimeType || type || 'audio/webm', ext = mime.includes('mp4') ? 'mp4' : mime.includes('ogg') ? 'ogg' : 'webm'
      if (!annule.current) onFini(new Blob(morceaux.current, { type: mime.split(';')[0] }), ext)
    }
    annule.current = false; rec.current = r; debut.current = Date.now(); setSecondes(0); r.start(); setActif(true)
  }
  const annule = useRef(false)
  const arreter = (annuler = false) => { annule.current = annuler; rec.current?.stop(); setActif(false) }
  return { actif, secondes, demarrer, arreter }
}

export default function DossierMessages({ dossierId, onLu }: { dossierId: string; onLu?: () => void }) {
  const { session, isStaff } = useAuth()
  const moi = session.user.id
  const [msgs, setMsgs] = useState<Message[] | null>(null)
  const [enAttente, setEnAttente] = useState<string[]>([])
  const [txt, setTxt] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const fin = useRef<HTMLDivElement>(null)
  // 16/12/2026 : « La saisie écrit… » (et la saisie voit « Le bureau écrit… »)
  const [ilEcrit, setIlEcrit] = useState(false), ecritC = useRef<ReturnType<typeof canalEcrit> | null>(null)
  useEffect(() => {
    let t = 0
    const c = canalEcrit(async () => supabase, dossierId, 'bureau', () => { setIlEcrit(true); window.clearTimeout(t); t = window.setTimeout(() => setIlEcrit(false), 4000) })
    ecritC.current = c
    return () => { c.fermer(); window.clearTimeout(t) }
  }, [dossierId])
  // 10/12/2026 (SQL 155) : qui est sur le dossier (technicien affecté, calibreur qui a le véhicule) → gros boutons « À qui ? » toujours visibles
  // pour le bureau ; le choix reste jusqu'à ce qu'on le change. Un technicien ou un calibreur connecté écrit toujours à l'équipe.
  const [presents, setPresents] = useState<Present[]>([])
  const [choixPour, setPour] = useState<Pour>('equipe')
  const pour: Pour = isStaff ? pourValide(choixPour, presents) : 'equipe'
  const [prog, setProg] = useState<Programme | null>(null)
  const [rdv, setRdv] = useState<string | null>(null)
  const avant = (go: (p: Pour) => void) => go(pour)
  const prevenir = (p: Pour) => {
    if (!isStaff) return
    // personne à prévenir pour un message « équipe » (le bureau l'est déjà par la notification de tout, SQL 91)
    // 10/12/2026 (audit) : « pour » transmis : un message au calibreur ne notifie plus le technicien interne (et inversement)
    if (p !== 'equipe') void notifyPush(dossierId, 'message', p)
    if (destinataires(p).technicien || destinataires(p).calibreur) void import('../tech/TechCrm').then((m) => m.appelerTech({ action: 'crm_message_notif', dossier: dossierId, pour: p })).catch(() => undefined)
  }
  async function annuler(id: number) {
    setErr('')
    const { data, error } = await supabase.rpc('annuler_message_programme', { p_id: id })
    if (error || data !== true) setErr('Trop tard : ce message est déjà parti (ou déjà annulé).')
    await lire()
  }

  const lire = useCallback(async () => {
    const { data, error } = await supabase.from('dossier_messages').select('*').eq('dossier_id', dossierId).order('created_at')
    if (error) { setMsgs((m) => m ?? []); return }
    const l = (data ?? []) as Message[]
    setMsgs(l)
    // technicien : dès qu'il est sur le dossier (sa conversation s'ouvre au premier message) ; calibreur : dès qu'il a le véhicule (SQL 95)
    const [dz, cm] = await Promise.all([
      supabase.from('dossiers').select('tech_messagerie_at, tech_contact_id, date_intervention, technicien_id, sent_to_tech_at, calibreur_id, sent_to_calibreur_at').eq('id', dossierId).maybeSingle(),
      isStaff ? supabase.from('cal_missions').select('id').eq('dossier_id', dossierId).is('annule_at', null).limit(1) : Promise.resolve({ data: [] as { id: string }[] }),
    ])
    const dd = dz.data as { tech_messagerie_at?: string | null; tech_contact_id?: string | null; date_intervention?: string | null; technicien_id?: string | null; sent_to_tech_at?: string | null; calibreur_id?: string | null; sent_to_calibreur_at?: string | null } | null
    // 10/12/2026 (audit) : le technicien / calibreur INTERNE (compte du CRM, envoyé par « Envoyer au technicien / au calibreur ») compte aussi :
    // depuis SQL 155 il ne voit que les messages qui lui sont adressés, il faut donc pouvoir le choisir
    const tech = !!(dd?.tech_contact_id || dd?.tech_messagerie_at || (dd?.technicien_id && dd?.sent_to_tech_at))
    const calib = (cm.data ?? []).length > 0 || !!(dd?.calibreur_id && dd?.sent_to_calibreur_at)
    setPresents([...(tech ? ['technicien' as const] : []), ...(calib ? ['calibreur' as const] : [])])
    setRdv(dd?.date_intervention ?? null)
    // marqué lu : tout ce qui est affiché
    if (l.some((m) => m.author_id !== moi)) {
      const r = await supabase.from('dossier_messages_lus').upsert({ dossier_id: dossierId, user_id: moi, lu_at: new Date().toISOString() }, { onConflict: 'dossier_id,user_id' })
      if (!r.error) onLu?.()
    }
  }, [dossierId, moi, onLu, isStaff])
  useEffect(() => {
    void lire()
    const t = setInterval(() => { if (!document.hidden) void lire() }, 30_000)
    return () => clearInterval(t)
  }, [lire])
  useEffect(() => { fin.current?.scrollIntoView({ block: 'nearest' }) }, [msgs?.length, enAttente.length])

  const micro = useMicro((b, ext) => avant((p) => void envoyerVocal(b, ext, p)))
  async function envoyerVocal(b: Blob, ext: string, pour: Pour) {
    if (b.size < 1500) { setErr('Vocal trop court.'); return }
    setBusy(true); setErr('')
    const path = `${dossierId}/${uuid()}.${ext}`
    const up = await supabase.storage.from('dossier-docs').upload(path, b, { contentType: b.type || 'audio/webm', upsert: false })
    if (up.error) { setBusy(false); setErr('Vocal non envoyé (réseau ?). Réessayez.'); return }
    const { error } = await supabase.from('dossier_messages').insert({ dossier_id: dossierId, body: '🎤 Message vocal', author_id: moi, vocal: path, pour })
    setBusy(false)
    if (error) { await supabase.storage.from('dossier-docs').remove([path]); setErr('Vocal non envoyé. Réessayez.'); return }
    prevenir(pour)
    await lire()
  }
  function envoyer() { const body = txt.trim(); if (body) avant((p) => void envoyerTexte(body, p)) }
  async function envoyerTexte(body: string, pour: Pour) {
    // 10/12/2026 (SQL 155) : programmé → posé maintenant avec son heure d'envoi ; la tâche de chaque minute l'envoie et prévient le destinataire
    let envoyer_at: string | null = null
    if (prog && isStaff) { const v = validerEnvoi(prog.jour, prog.heure); if (!v.ok) return setErr(v.error); envoyer_at = v.iso }
    setBusy(true); setErr('')
    const r = await ecrire({ table: 'dossier_messages', action: 'insert', values: { dossier_id: dossierId, body, author_id: moi, pour, ...(envoyer_at ? { envoyer_at } : {}) }, label: envoyer_at ? 'Message programmé' : 'Message', dossierId })
    setBusy(false)
    if (!r.ok) return setErr(r.error ? `Message non envoyé : ${r.error.replace(/^.*?: /, '')}` : 'Message non envoyé.')
    setTxt(''); setProg(null)
    if (r.enAttente) { setEnAttente((x) => [...x, body]); return }
    if (!envoyer_at) prevenir(pour)
    await lire()
  }

  return (
    <div className="msgs">
      {msgs === null ? <p className="muted small">Chargement…</p> : msgs.length === 0 && enAttente.length === 0
        ? <p className="muted small">Aucun message. Écris ici ce que l’équipe doit savoir sur ce dossier (client absent, pièce manquante, accès…). Le client ne le voit pas.</p>
        : <div className="msgs-fil">
          {/* 25/11/2026 : comme WhatsApp : mes messages à droite en vert, les autres à gauche avec le nom, l'heure dans la bulle, un séparateur par jour */}
          {msgs.map((m, i) => {
            const jour = jourMsg(m.created_at), avant = i > 0 ? jourMsg(msgs[i - 1]!.created_at) : ''
            const mien = m.author_id === moi
            return (<Fragment key={m.id}>
              {jour !== avant && <div className="wa-jour"><span>{jour}</span></div>}
              <div className={`msg${mien ? ' moi' : ''}${m.author_role === 'appel' ? ' appel-msg' : ''}${etatMessage(m) === 'programme' ? ' programme' : etatMessage(m) === 'annule' ? ' annule' : ''}`}>
                {!mien && <div className="msg-qui">{m.author_nom ?? 'Équipe'}{m.author_role && m.author_role !== 'saisie' ? ` · ${ROLE[m.author_role] ?? m.author_role}` : ''}</div>}
                <div className="msg-txt">{m.vocal ? <Vocal path={m.vocal} /> : m.body}<span className="wa-heure">{heureMsg(m.created_at)}{mien ? ' ✓✓' : ''}</span></div>
                {etiquettePour(m.pour) && <span className="msg-pour">{etiquettePour(m.pour)}</span>}
                <EtatProgramme m={m} onAnnuler={isStaff ? () => void annuler(m.id) : undefined} />
                {m.audio && <Lecteur src={m.audio} label="Enregistrement de l’appel" />}
              </div>
            </Fragment>)
          })}
          {enAttente.map((b, i) => <div key={`a${i}`} className="msg moi attente"><div className="msg-txt">{b}<span className="wa-heure">🕓</span></div></div>)}
          <div ref={fin} />
        </div>}
      {isStaff && <ChoixPour presents={presents} valeur={pour} onChange={setPour} />}
      {isStaff && !micro.actif && <Programmer valeur={prog} onChange={setProg} dateIntervention={rdv} />}
      {ilEcrit && <p className="wa-ecrit" role="status"><span className="wa-points"><i /><i /><i /></span> La saisie écrit…</p>}
      <div className="msgs-saisie">
        {!micro.actif && <textarea rows={1} maxLength={2000} value={txt} placeholder="Message" onChange={(e) => { setTxt(e.target.value); ecritC.current?.signaler() }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void envoyer() } }} aria-label="Message" />}
        {micro.actif
          ? <><span className="wa-rec">● {Math.floor(micro.secondes / 60)}:{String(micro.secondes % 60).padStart(2, '0')}</span>
              <button className="wa-annuler" onClick={() => micro.arreter(true)} aria-label="Annuler le vocal">✕</button>
              <button className="wa-envoyer" onClick={() => micro.arreter()} aria-label="Envoyer le vocal">➤</button></>
          : txt.trim()
            ? <button className="wa-envoyer" disabled={busy} onClick={() => void envoyer()} aria-label={prog ? 'Programmer' : 'Envoyer'} title={prog ? 'Programmer l’envoi' : 'Envoyer'}>{busy ? '…' : prog ? '⏰' : '➤'}</button>
            : <button className="wa-envoyer" disabled={busy} onClick={() => void micro.demarrer().catch(() => setErr('Micro refusé : autorisez le micro dans le navigateur.'))} aria-label="Enregistrer un vocal">{busy ? '…' : '🎤'}</button>}
      </div>
      {err && <p className="error" role="alert">{err}</p>}
    </div>
  )
}
