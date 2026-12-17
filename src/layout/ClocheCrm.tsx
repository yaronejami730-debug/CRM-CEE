// 16/12/2026 (propriétaire) : la cloche de notifications aussi dans le CRM (en haut à droite).
// Mêmes notifications que la cloche de la saisie (rpc crm_cloche, SQL 165). « Lu » est gardé sur l'appareil :
// ce que le bureau a vu reste à voir pour la saisie.
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { habiller, type TypeAlerte } from '../../supabase/functions/_shared/alerte-texte'

interface Notif { id: number; dossier_id: string; type: TypeAlerte; texte: string; le: string; numero: string | null; client: string | null; plaque: string | null; vehicule: string | null }
const ICONE: Record<string, string> = { message: '💬', piece: '📄', declaration: '✅', relance: '🔁', rappel: '⏰', photos: '📷', appel: '📞', etape: '📌', technicien: '🔧', suivi: '🔥' }
const CLE = 'crm-cloche-lus'
const lireLus = (): Set<number> => { try { return new Set(JSON.parse(localStorage.getItem(CLE) ?? '[]') as number[]) } catch { return new Set() } }
const garderLus = (s: Set<number>) => { try { localStorage.setItem(CLE, JSON.stringify([...s].slice(-600))) } catch { /* stockage plein : sans gravité */ } }
const quand = (iso: string) => { const d = new Date(iso); return `${d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Paris' })} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).replace(':', ' h ')}` }
const ilYa = (iso: string) => { const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000); return m < 1 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : m < 24 * 60 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j` }

export default function ClocheCrm() {
  const nav = useNavigate()
  const [l, setL] = useState<Notif[]>([]), [lus, setLus] = useState<Set<number>>(lireLus), [ouvert, setOuvert] = useState(false), [sonne, setSonne] = useState(false)
  useEffect(() => {
    let dernier = 0
    const lire = () => void supabase.rpc('crm_cloche').then(({ data, error }) => {
      if (error || !Array.isArray(data)) return   // SQL 165 pas encore appliqué : pas de cloche, rien ne casse
      const n = data as Notif[]
      const max = n.reduce((m, x) => Math.max(m, x.id), 0)
      if (dernier && max > dernier) { setSonne(true); window.setTimeout(() => setSonne(false), 2500) }
      dernier = max; setL(n)
    })
    lire()
    const t = window.setInterval(() => { if (!document.hidden) lire() }, 30_000)
    return () => window.clearInterval(t)
  }, [])
  const nonLues = l.filter((x) => !lus.has(x.id)).length
  const marquer = (ids: number[]) => { const s = new Set(lus); ids.forEach((i) => s.add(i)); garderLus(s); setLus(s) }
  return (
    <div className="cloche cloche-crm">
      <button type="button" className={`cloche-btn${nonLues ? ' active' : ''}${sonne ? ' sonne' : ''}`} aria-label={`${nonLues} notification${nonLues > 1 ? 's' : ''}`} aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
        {nonLues > 0 && <span className="cloche-n">{nonLues > 99 ? '99+' : nonLues}</span>}
      </button>
      {ouvert && <>
        <div className="cloche-fond" onClick={() => setOuvert(false)} />
        <div className="cloche-panneau" role="dialog" aria-label="Notifications">
          <div className="cloche-titre"><b>Notifications</b>{nonLues > 0 && <button type="button" className="btn-lien" onClick={() => marquer(l.map((x) => x.id))}>Tout marquer comme lu</button>}</div>
          {l.length === 0 ? <p className="muted cloche-vide">Aucune notification 👍</p> : <ul className="notifs">
            {l.map((x) => {
              const h = habiller(x.type, x.texte, x.client ?? '', x.numero ?? '', new Date(x.le))
              const lu = lus.has(x.id)
              return (
                <li key={x.id}><button type="button" className={`notif${lu ? ' lu' : ''}`} onClick={() => { marquer(l.filter((n) => n.dossier_id === x.dossier_id).map((n) => n.id)); setOuvert(false); nav(`/dossiers/${x.dossier_id}`) }}>
                  <span className="notif-ic">{ICONE[x.type] ?? '🔔'}</span>
                  <span className="notif-corps">
                    <b>{h.titre}</b><span>{h.corps.split('\n')[0]}</span>
                    {(x.client || x.vehicule || x.plaque) && <span className="notif-ref">{[x.client || x.numero, x.vehicule, x.plaque].filter(Boolean).join(' - ')}</span>}
                    <small className="notif-quand">· {quand(x.le)} · {ilYa(x.le)}</small></span>
                  {!lu && <span className="notif-point" aria-label="non lue" />}
                </button></li>)
            })}
          </ul>}
        </div>
      </>}
    </div>
  )
}
