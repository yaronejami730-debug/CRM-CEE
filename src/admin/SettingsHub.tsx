import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { useAuth } from '../lib/auth'
import type { Perm } from '../lib/permissions'
import { ClipboardCheck, FileDown, LayoutDashboard, ShieldCheck, Truck, Users } from '../ui/icons'
import DateChamp from '../ui/DateChamp'

// Réglages rangés en 5 rubriques (21/11/2026, après audit) au lieu de 9 cartes à plat. Mêmes écrans, mêmes droits.
// « Contacts internes » n'est plus ici : c'est « Équipe », dans le menu Plus.
type Item = { to: string; t: string; d: string; perm?: Perm }
const RUBRIQUES: { titre: string; icon: JSX.Element; items: Item[] }[] = [
  { titre: 'Équipe et accès', icon: <Users size={20} />, items: [
    { to: '/reglages/utilisateurs', t: 'Utilisateurs', d: 'Comptes d’accès : créer, activer, changer le rôle', perm: 'utilisateurs' },
    { to: '/reglages/roles', t: 'Rôles et droits (avancé)', d: 'Qui voit quel écran', perm: 'utilisateurs' },
  ] },
  { titre: 'Tarifs et partenaires', icon: <Truck size={20} />, items: [
    { to: '/reglages/tarifs', t: 'Tarifs partenaires', d: 'Prix par commune de chaque technicien, lien d’apporteur, facturation du mois', perm: 'modeles' },
    { to: '/reglages/marge', t: 'Rentabilité', d: 'Objectif de marge, associés, dépenses d’acquisition et charges fixes du mois', perm: 'utilisateurs' },
    { to: '/reglages/parkings', t: 'Parkings couverts', d: 'Lieux de repli quand la pluie est probable', perm: 'modeles' },
  ] },
  { titre: 'Documents et modèles', icon: <ClipboardCheck size={20} />, items: [
    { to: '/reglages/documents', t: 'Société', d: 'Mentions légales (en-tête de l’export PDF)', perm: 'modeles' },
    { to: '/reglages/checklist', t: 'Checklist du technicien (avancé)', d: 'Étapes et photos demandées au technicien', perm: 'modeles' },
  ] },
  { titre: 'Mon compte', icon: <ShieldCheck size={20} />, items: [
    { to: '/reglages/securite', t: 'Sécurité', d: 'Double authentification (code à 6 chiffres), fortement recommandée' },
  ] },
  { titre: 'Données', icon: <FileDown size={20} />, items: [
    { to: '/reglages/rgpd', t: 'RGPD et conservation', d: 'Durée de conservation des dossiers clos, suppression des anciens', perm: 'rgpd' },
  ] },
]

export default function SettingsHub() {
  const { can } = useAuth()
  return (
    <div className="page">
      <header className="page-head"><div className="page-head-main"><h1>Réglages</h1><p className="sub">Accès, tarifs, documents et données</p></div></header>
      <main className="reg-rubriques">
        {RUBRIQUES.map((r) => ({ ...r, items: r.items.filter((i) => !i.perm || can(i.perm)) })).filter((r) => r.items.length > 0).map((r) => (
          <section key={r.titre} className="panel">
            <h2 className="ph"><span className="kpi-ico">{r.icon}</span>{r.titre}</h2>
            {r.items.map((i) => <Link key={i.to} to={i.to} className="reg-lien"><div><b>{i.t}</b><span className="muted small">{i.d}</span></div><span aria-hidden="true">›</span></Link>)}
          </section>))}
        {can('utilisateurs') && <ReimportRG />}
        {can('contacts') && <p className="muted small"><LayoutDashboard size={14} style={{ verticalAlign: -2 }} /> Les personnes (techniciens, partenaires, apporteurs) se gèrent dans <Link className="link" to="/contacts">Plus › Équipe</Link>.</p>}
      </main>
    </div>
  )
}

/** 01/12/2026 : réimport des e-mails Réseau Glace depuis la boîte contact@ (messages coupés par le webhook → remplacés par le texte entier) */
function ReimportRG() {
  const [depuis, setDepuis] = useState('2026-11-20'), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  async function go() {
    setBusy(true); setMsg(null)
    try {
      const { data } = await supabase.auth.getSession()
      const r = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/reseauglace-mail`, { method: 'POST', headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'resync', depuis }) })
      const j = (await r.json().catch(() => ({}))) as Record<string, number | string>
      if (!r.ok) throw new Error(String(j.error ?? 'Réimport impossible.'))
      setMsg({ ok: true, t: `${j.lus} e-mail(s) lus : ${j.corriges} message(s) complétés, ${j.postes} ajouté(s), ${j.identiques} déjà complets${Number(j.sans_dossier) ? `, ${j.sans_dossier} sans dossier trouvé` : ''}${Number(j.erreurs) ? `, ${j.erreurs} erreur(s)` : ''}.` })
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy(false)
  }
  return (
    <section className="panel">
      <h2 className="ph">E-mails Réseau Glace</h2>
      <p className="muted small">Relit les e-mails de Réseau Glace reçus dans la boîte contact@ depuis la date choisie : les messages coupés dans la messagerie des dossiers sont remplacés par le texte entier, ceux qui manquent sont ajoutés (sans notification).</p>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <label className="small">Depuis le <DateChamp value={depuis} onChange={(v) => setDepuis(v)} /></label>
        <button type="button" className="btn primary small" style={{ width: 'auto' }} disabled={busy || !depuis} onClick={() => void go()}>{busy ? 'Réimport en cours…' : 'Réimporter les e-mails'}</button>
      </div>
      {msg && <p className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</p>}
    </section>
  )
}
