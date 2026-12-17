import { useEffect, useState } from 'react'

// 09/12/2026 (SQL 149) : UNE seule façon de faire. Le calibreur dit seulement s'il est disponible (Oui / Non) depuis le bouton de l'e-mail,
// sans l'app ni le code ; seul le bureau confirme ensuite le rendez-vous. La page attend un clic (les antivirus qui ouvrent les liens ne répondent rien).
// La première réponse de l'équipe compte : si un collègue a déjà répondu, la page le dit.
const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/technicien`
interface Info { quand: string; plaque: string | null; vehicule: string | null; ville: string | null; reponse: boolean | null; repondu_at: string | null; repondu_par: string | null; ferme: boolean; deja?: boolean }
const le = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', ' h ')

export default function DisponibiliteCalibrage() {
  const q = new URLSearchParams(location.search), c = q.get('c') ?? '', t = q.get('t') ?? ''
  const [info, setInfo] = useState<Info | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [vient, setVient] = useState(false)
  const appel = async (action: 'cal_dispo_voir' | 'cal_dispo_repondre', ok?: boolean): Promise<Info> => {
    if (import.meta.env.DEV && q.has('apercu')) {   // aperçu local (dev seulement), aucune donnée réelle
      const deja = q.has('deja')
      return { quand: 'mardi 15 décembre à 10 h 30', plaque: 'GH-123-AB', vehicule: 'Peugeot 3008', ville: 'Chaville', ferme: false,
        reponse: deja ? true : action === 'cal_dispo_repondre' ? ok! : null, repondu_at: deja || action === 'cal_dispo_repondre' ? new Date().toISOString() : null, repondu_par: deja ? 'app' : 'e-mail' }
    }
    const r = await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, c, t, ok }), cache: 'no-store', referrerPolicy: 'no-referrer' })
    const j = (await r.json().catch(() => ({}))) as Info & { error?: string }
    if (!r.ok) throw new Error(j.error ?? 'Une erreur est survenue. Réessayez.')
    return j
  }
  useEffect(() => { appel('cal_dispo_voir').then(setInfo).catch((e: Error) => setErr(e.message)) }, [])  // eslint-disable-line react-hooks/exhaustive-deps
  async function repondre(ok: boolean) {
    setBusy(true); setErr('')
    try { const j = await appel('cal_dispo_repondre', ok); setVient(!j.deja); setInfo(j) } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }
  // 10/12/2026 (demande du propriétaire) : mêmes beaux boutons Oui / Non que partout (src/ui/Choix.tsx), recopiés en styles en ligne
  // (page publique ouverte depuis l'e-mail) : côte à côte, bord gris, coins 14 px ; celui touché se colore (vert pour oui, noir pour non).
  const [touche, setTouche] = useState<boolean | null>(null)
  const bouton = (oui: boolean) => {
    const on = busy && touche === oui, fond = oui ? '#15803D' : '#1C1917'
    return { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', minHeight: 54, padding: '8px 14px', borderRadius: 14,
      border: `2px solid ${on ? fond : '#e4e4e7'}`, background: on ? fond : '#fff', color: on ? '#fff' : '#1C1917', font: '700 16px/1.15 system-ui, -apple-system, sans-serif',
      boxShadow: on ? '0 4px 14px rgba(23,23,26,.16)' : '0 1px 0 rgba(23,23,26,.04)', cursor: busy ? 'default' : 'pointer', opacity: busy && !on ? 0.55 : 1 } as const
  }

  return (
    <main style={{ maxWidth: 480, margin: '0 auto', padding: '32px 18px', fontFamily: 'system-ui, -apple-system, sans-serif', color: '#1C1917' }}>
      <h1 style={{ fontSize: 22, margin: '0 0 6px' }}>Eco Habitat</h1>
      <p style={{ color: '#78716C', margin: '0 0 20px' }}>Calibrage : êtes-vous disponible ?</p>
      {err && <p role="alert" style={{ padding: 14, borderRadius: 12, background: '#FEF2F2', color: '#B91C1C' }}>{err}</p>}
      {!err && !info && <p>Chargement…</p>}
      {info && <>
        <div style={{ padding: 16, borderRadius: 16, background: '#F4EFE9', display: 'grid', gap: 6, marginBottom: 18 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>📅 Calibrage {info.quand}</div>
          {(info.vehicule || info.plaque) && <div>🚗 {[info.vehicule, info.plaque].filter(Boolean).join(' · ')}</div>}
          {info.ville && <div>📍 {info.ville}</div>}
        </div>
        {info.ferme ? <p role="status" style={{ padding: 14, borderRadius: 12, background: '#F4F4F5' }}>Ce créneau n’est plus d’actualité : regardez le dernier e-mail reçu.</p>
          : info.reponse != null ? <p role="status" style={{ padding: 14, borderRadius: 12, background: info.reponse ? '#F0FDF4' : '#F4F4F5', color: info.reponse ? '#15803D' : '#1C1917', fontWeight: 700 }}>
            {vient ? (info.reponse ? '✅ Merci, c’est noté : vous êtes disponible.' : 'C’est noté : vous n’êtes pas disponible.')
              : <>Déjà répondu{info.repondu_par === 'app' ? ' dans l’app' : info.repondu_par === 'e-mail' ? ' depuis l’e-mail' : ''}{info.repondu_at ? ` le ${le(info.repondu_at)}` : ''} : {info.reponse ? 'disponible' : 'pas disponible'}. Rien d’autre à faire.</>}
            <span style={{ display: 'block', fontWeight: 400, marginTop: 8, color: '#57534E' }}>C’est Eco Habitat qui confirme ensuite le rendez-vous : vous recevrez « Calibrage confirmé » par e-mail et SMS.</span></p>
          : <div role="group" aria-label="Êtes-vous disponible ?" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
            <button type="button" disabled={busy} style={bouton(true)} onClick={() => { setTouche(true); void repondre(true) }}>{busy && touche ? 'Envoi…' : 'Oui, disponible'}</button>
            <button type="button" disabled={busy} style={bouton(false)} onClick={() => { setTouche(false); void repondre(false) }}>{busy && touche === false ? 'Envoi…' : 'Non, pas disponible'}</button>
          </div>}
      </>}
    </main>
  )
}
