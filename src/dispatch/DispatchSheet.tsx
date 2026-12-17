import { useEffect, useState } from 'react'
import { qCalibreurs, qProfiles } from '../offline/queries'
import { describeLoadError } from '../offline/cache'
import type { Dossier, Profile } from '../dossiers/types'
import { getContact, notifyPush, patchDossier, type ContactInfo } from './api'
import { appUrl, calibreurMessage, mailLink, smsLink, techMessage, waLink } from './messages'
import { useOutbox } from '../offline/hooks'
import { supabase } from '../supabase'
import { missingForTech, missingText } from './missing'
import BandeauPrincipe from '../dossiers/BandeauPrincipe'

type Kind = 'tech' | 'calibreur'
const DURATIONS = [[24, '24 heures'], [72, '3 jours']] as const

function Channels({ contact, text, subject }: { contact: ContactInfo | null; text: string; subject: string }) {
  const [copied, setCopied] = useState(false)
  const wa = contact?.whatsapp || contact?.telephone
  return (
    <div className="card">
      <b>Envoyer le message</b>
      <p className="muted small" style={{ whiteSpace: 'pre-wrap' }}>{text}</p>
      <div className="gen">
        {wa && <a className="btn primary" href={waLink(wa, text)} target="_blank" rel="noreferrer">💬 WhatsApp</a>}
        {contact?.telephone && <a className="btn" href={smsLink(contact.telephone, text)}>✉️ SMS</a>}
        {contact?.email && <a className="btn" href={mailLink(contact.email, subject, text)}>📧 Email</a>}
        <button className="btn" onClick={() => { navigator.clipboard?.writeText(text); setCopied(true) }}>{copied ? '✓ Copié' : 'Copier le message'}</button>
      </div>
      {!contact && <p className="muted small">Aucun contact lié : lie-le dans Réglages › Utilisateurs pour envoyer en un clic.</p>}
    </div>
  )
}

export default function DispatchSheet({ kind, dossier, onClose, onDone }: { kind: Kind; dossier: Dossier; onClose: () => void; onDone: () => void }) {
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [cals, setCals] = useState<{ id: string; label: string }[]>([])
  const [target, setTarget] = useState(kind === 'tech' ? dossier.technicien_id ?? '' : dossier.calibreur_id ?? '')
  const [contact, setContact] = useState<ContactInfo | null>(null)
  const [saved, setSaved] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [hours, setHours] = useState<number>(24)
  const [note, setNote] = useState('')
  const [link, setLink] = useState<{ url: string; expires: Date } | null>(null)
  // Technicien interne (nos employés) ou partenaire technicien (société sous-traitante) : deux listes distinctes
  const [ctypes, setCtypes] = useState<Record<string, { type: string; entreprise: string | null }>>({})
  const [group, setGroup] = useState<'interne' | 'partenaire'>('interne')
  const missing = kind === 'tech' && !dossier.sent_to_tech_at ? missingForTech(dossier) : []
  const pendingSync = useOutbox().filter((o) => o.dossierId === dossier.id).length

  useEffect(() => {
    qProfiles().then(setProfiles).catch(() => {})
    if (kind === 'tech') supabase.from('contacts').select('id,type,entreprise').in('type', ['Technicien', 'Partenaire technicien']).then(({ data }) => setCtypes(Object.fromEntries((data ?? []).map((c) => [c.id as string, { type: c.type as string, entreprise: c.entreprise as string | null }]))))
    if (kind === 'calibreur') qCalibreurs().then((d) => setCals(d.map((c) => ({ id: c.id, label: c.entreprise || `${c.prenom} ${c.nom}`.trim() })))).catch(() => {})
  }, [kind])

  const allTechs = profiles.filter((p) => p.role === 'technicien' && p.active !== false)
  const groupOf = (p: Profile): 'interne' | 'partenaire' => (p.contact_id && ctypes[p.contact_id]?.type === 'Partenaire technicien' ? 'partenaire' : 'interne')
  const techs = allTechs.filter((p) => groupOf(p) === group)
  // l'onglet de départ est celui du technicien déjà affecté
  const startGroup = allTechs.find((p) => p.id === dossier.technicien_id)
  useEffect(() => { if (startGroup) setGroup(groupOf(startGroup)) }, [startGroup?.id, ctypes]) // eslint-disable-line react-hooks/exhaustive-deps
  const techLabel = (p: Profile) => (group === 'partenaire' && p.contact_id && ctypes[p.contact_id]?.entreprise ? `${ctypes[p.contact_id]!.entreprise} — ${p.nom ?? ''}` : p.nom ?? p.id.slice(0, 6))
  const profile = allTechs.find((p) => p.id === target)
  const calAccount = profiles.find((p) => p.role === 'calibreur' && p.active !== false && p.contact_id && p.contact_id === target)
  const contactId = kind === 'tech' ? profile?.contact_id ?? null : target || null
  useEffect(() => { getContact(contactId).then(setContact) }, [contactId])

  const fail = (m: string | null) => { if (m) setErr(describeLoadError({ message: m }, 'Envoi')); return !!m }

  async function sendTech() {
    if (!target) return setErr('Choisis un technicien.')
    if (missing.length) return setErr(`${missingText(missing)}.`)
    setBusy('tech'); setErr('')
    const m = await patchDossier(dossier.id, { technicien_id: target, sent_to_tech_at: new Date().toISOString(), tech_seen_at: null })
    setBusy('')
    if (fail(m)) return
    setSaved(true); onDone(); void notifyPush(dossier.id, 'tech')
  }
  async function markCal() {
    if (pendingSync > 0) return `${pendingSync} élément(s) du technicien ne sont pas encore synchronisés : attends la fin de l'envoi pour ne pas transmettre un dossier incomplet.`
    return patchDossier(dossier.id, { calibreur_id: target, sent_to_calibreur_at: new Date().toISOString() })
  }
  async function sendCalApp() {
    if (!target) return setErr('Choisis un calibreur.')
    setBusy('app'); setErr('')
    const m = await markCal(); setBusy('')
    if (fail(m)) return
    setSaved(true); onDone(); void notifyPush(dossier.id, 'calibreur')
  }
  async function sendCalLink() {
    if (!target) return setErr('Choisis un calibreur.')
    setBusy('link'); setErr('')
    try {
      const { buildExport, shareLink } = await import('../export/exportService')
      const r = await buildExport(dossier.id, setStep, { mode: 'calibreur', note })
      const l = await shareLink(r.path, `${r.base}.zip`, hours)
      const m = await markCal()
      if (fail(m)) { setBusy(''); return }
      setLink(l); setSaved(true); onDone(); void notifyPush(dossier.id, 'calibreur')
    } catch (e) { setErr((e as Error).message || 'Échec de la préparation du dossier.') }
    setBusy(''); setStepText('')
  }
  const [stepText, setStepText] = useState('')
  const setStep = (s: string) => setStepText(s)

  const prenom = contact?.prenom || null
  const text = kind === 'tech' ? techMessage(dossier, prenom, appUrl(dossier.id)) : calibreurMessage(dossier, prenom, link?.url ?? appUrl(dossier.id), link?.expires)

  return (
    <div className="overlay"><div className="sheet dform">
      <button className="close" onClick={onClose} aria-label="Fermer">✕</button>
      <h2>{kind === 'tech' ? 'Envoyer au technicien' : 'Envoyer au calibreur'}</h2>
      <p className="muted small">{dossier.plaque} · {[dossier.marque, dossier.modele].filter(Boolean).join(' ')}</p>
      {kind === 'tech' && <BandeauPrincipe quand={dossier.rdv_principe_at} par={dossier.rdv_principe_par} />}

      {kind === 'tech' ? (
        <>
          {missing.length > 0 && <p className="alert-o" role="alert">{missingText(missing)} pour pouvoir envoyer au technicien. Complète l’onglet Infos du dossier.</p>}
          <div className="seg" role="group" aria-label="Type de technicien">
            <button type="button" className={group === 'interne' ? 'on' : ''} onClick={() => { setGroup('interne'); setTarget(''); setSaved(false) }}>Technicien interne</button>
            <button type="button" className={group === 'partenaire' ? 'on' : ''} onClick={() => { setGroup('partenaire'); setTarget(''); setSaved(false) }}>Partenaire technicien</button>
          </div>
          <label>{group === 'interne' ? 'Technicien (employé)' : 'Partenaire technicien'}
            <select value={target} onChange={(e) => { setTarget(e.target.value); setSaved(false) }}>
              <option value="">Choisir…</option>{techs.map((p) => <option key={p.id} value={p.id}>{techLabel(p)}</option>)}</select></label>
          {techs.length === 0 && <p className="muted small">Aucun {group === 'interne' ? 'technicien interne' : 'partenaire technicien'} avec un compte actif. Crée la fiche dans Contacts internes avec « Créer un compte ».</p>}
          <p className="muted small">Le dossier apparaît dans l’application du technicien avec le badge « Nouveau ». Il voit la checklist et peut prendre les photos horodatées.</p>
          {!saved && <div className="actions"><button className="btn primary" disabled={!target || !!busy || missing.length > 0} onClick={sendTech}>{busy ? 'Envoi…' : dossier.sent_to_tech_at ? 'Réaffecter et renvoyer' : 'Affecter et envoyer'}</button></div>}
        </>
      ) : (
        <>
          {!dossier.tech_done_at && <p className="alert-o">⚠️ Le technicien n’a pas encore terminé son intervention : les photos « après » peuvent manquer.</p>}
          <label>Calibreur
            <select value={target} onChange={(e) => { setTarget(e.target.value); setSaved(false); setLink(null) }}>
              <option value="">Choisir…</option>{cals.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
          {target && <p className="muted small">{calAccount ? `✅ Compte calibreur lié : ${calAccount.nom}. Il verra le véhicule dans son espace et répondra « calibré » ou « non calibré ».` : 'Pas de compte calibreur lié : utilise le lien sécurisé ci-dessous (ou crée son compte dans Réglages › Utilisateurs).'}</p>}
          {!saved && (
            <>
              <div className="actions"><button className="btn primary" disabled={!target || !!busy} onClick={sendCalApp}>{busy === 'app' ? 'Envoi…' : 'Envoyer dans l’application'}</button></div>
              <fieldset><legend>Ou : lien sécurisé (sans compte)</legend>
                <label>Validité du lien<select value={hours} onChange={(e) => setHours(+e.target.value)}>{DURATIONS.map(([h, l]) => <option key={h} value={h}>{l}</option>)}</select></label>
                <label>Message pour le calibreur (optionnel)<textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
                <p className="muted small">Contient uniquement le véhicule (plaque, marque, modèle, VIN, équipements) et les photos utiles au calibrage. Jamais le client, l’assurance ni les montants.</p>
                <div className="actions"><button className="btn" disabled={!target || !!busy} onClick={sendCalLink}>{busy === 'link' ? stepText || 'Préparation…' : 'Préparer le lien sécurisé'}</button></div>
              </fieldset>
            </>
          )}
        </>
      )}

      <div className="form-bar">{err && <p className="error" role="alert">{err}</p>}</div>
      {saved && <><p className="okmsg">{kind === 'tech' ? 'Dossier affecté ✓' : 'Dossier envoyé au calibreur ✓'}</p>
        <Channels contact={contact} text={text} subject={`Dossier ${dossier.plaque}`} /></>}
    </div></div>
  )
}
