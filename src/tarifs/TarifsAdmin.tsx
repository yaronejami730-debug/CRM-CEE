import { Link } from 'react-router-dom'
import TechnicienForm, { type ContactLite } from './TechnicienForm'
import ApporteurForm, { commissionTexte, TYPE_APPORTEUR } from './ApporteurForm'
import { creerOuLierCompte } from './compteAcces'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { dateTimeFR } from '../dossiers/types'
import { chargerCommunes, type Commune } from './communes'
import { TARIFS_DEFAUT, grillePerimee, peutCalculer, type Partenaire, type TarifReglages } from './grille'
import { lireReglages, recalculerEtEnregistrer } from './grilleApi'
import Facturation from './Facturation'
import DemoPlanning from '../rdv/DemoPlanning'
import { CARBURANTS } from './carburant'
import { PLANNING_DEFAUT, lirePlanning, type Planning } from '../rdv/planning'
import { generateToken } from '../../supabase/functions/_shared/token'
const TarifMap = lazy(() => import('./TarifMap'))

type Onglet = 'partenaires' | 'planning' | 'facturation'
const nomContact = (c: ContactLite) => c.entreprise || `${c.prenom} ${c.nom}`.trim()

// Réglages › Tarifs partenaires : fiches des partenaires techniciens et grilles de prix par commune, paramètres globaux (tarif et météo), facturation.
export default function TarifsAdmin() {
  const [onglet, setOnglet] = useState<Onglet>('partenaires')
  const [contacts, setContacts] = useState<ContactLite[]>([])
  const [parts, setParts] = useState<Record<string, Partenaire>>({})
  const [reg, setReg] = useState<TarifReglages>(TARIFS_DEFAUT)
  const [communes, setCommunes] = useState<Commune[] | null>(null)
  const [edit, setEdit] = useState<ContactLite | null>(null); const [carte, setCarte] = useState<string | null>(null)
  const [calc, setCalc] = useState<{ id: string; f: number } | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [ready, setReady] = useState(false)
  const [plan, setPlan] = useState<Planning>(PLANNING_DEFAUT)
  const enCours = useRef(false)
  const [tick, setTick] = useState(0)   // relance la détection quand un recalcul se termine pendant qu'une autre grille est devenue périmée

  const noms = Object.fromEntries(contacts.map((c) => [c.id, nomContact(c)]))
  const [comptes, setComptes] = useState<Set<string>>(new Set())   // fiches (contacts) qui ont un compte d'accès : sans compte, impossible de leur affecter un rendez-vous
  const [creation, setCreation] = useState('')
  const [nouveau, setNouveau] = useState(false)
  const [nouvelApporteur, setNouvelApporteur] = useState(false); const [editApporteur, setEditApporteur] = useState<ContactLite | null>(null)
  const [suppression, setSuppression] = useState('')   // id de la fiche dont la suppression attend sa confirmation
  const [lien, setLien] = useState<{ id: string; url: string; copie: boolean } | null>(null)   // lien d'apporteur d'affaires affiché sous une fiche

  // Lien d'apporteur d'affaires : créé une fois par fiche (jeton), copié dans le presse-papiers, à envoyer au technicien
  async function lienApporteur(c: ContactLite) {
    setMsg(null)
    let t = c.apporteur_token ?? null
    if (!t) {
      t = generateToken()
      const { error } = await supabase.from('contacts').update({ apporteur_token: t }).eq('id', c.id)
      if (error) return setMsg({ ok: false, text: `Lien non créé : ${error.message.replace(/^.*?: /, '')}` })
      setContacts((cs) => cs.map((x) => (x.id === c.id ? { ...x, apporteur_token: t } : x)))
    }
    // Adresse officielle du site, jamais celle de l'écran en cours (aperçu Vercel, domaine sans www…) : la fonction n'accepte que l'origine officielle
    const url = `${/(^|\.)expressparebrise\.io$/.test(location.hostname) ? location.origin : 'https://crm-eco-cee.vercel.app'}/apporteur/${t}`
    let copie = false
    try { await navigator.clipboard.writeText(url); copie = true } catch { /* presse-papiers indisponible : le lien reste affiché */ }
    setLien({ id: c.id, url, copie })
  }
  const load = useCallback(async () => {
    supabase.from('profiles').select('contact_id').not('contact_id', 'is', null).then(({ data }) => setComptes(new Set(((data ?? []) as { contact_id: string }[]).map((x) => x.contact_id))))
    const [c, p, r, pl] = await Promise.all([
      supabase.from('contacts').select('id,type,nom,prenom,entreprise,telephone,email,apporteur_token').in('type', ['Technicien', 'Partenaire technicien', 'Partenaire', 'Calibreur', TYPE_APPORTEUR]).order('nom'),
      supabase.from('partenaires_tarif').select('*'), lireReglages(), lirePlanning().catch(() => PLANNING_DEFAUT)])
    setPlan(pl)
    setContacts((c.data ?? []) as ContactLite[])
    setParts(Object.fromEntries(((p.data ?? []) as Partenaire[]).map((x) => [x.contact_id, x])))
    setReg(r.tarifs); setReady(true)
    return { parts: (p.data ?? []) as Partenaire[], reg: r.tarifs }
  }, [])
  useEffect(() => { void load(); chargerCommunes().then(setCommunes).catch(() => setMsg({ ok: false, text: 'Liste des communes indisponible.' })) }, [load])

  const recalculer = useCallback(async (p: Partenaire, r: TarifReglages, cs: Commune[]) => {
    setCalc({ id: p.contact_id, f: 0 })
    try { const n = await recalculerEtEnregistrer(p, r, cs, (f) => setCalc({ id: p.contact_id, f })); setParts((x) => ({ ...x, [p.contact_id]: n })); return true }
    catch (e) { setMsg({ ok: false, text: `Calcul impossible : ${(e as Error).message}` }); return false }
    finally { setCalc(null) }
  }, [])

  // Grilles absentes ou périmées (point de départ, min, max ou réglage modifié) : calcul automatique, une à la fois. Plus de bouton « Calculer ».
  const echecs = useRef<Set<string>>(new Set())   // une grille dont le calcul a échoué n'est pas retentée en boucle (on réessaie au prochain enregistrement)
  useEffect(() => {
    if (!ready || !communes || enCours.current) return
    const stale = Object.values(parts).filter((p) => peutCalculer(p) && (!p.grille || grillePerimee(p, reg)) && !echecs.current.has(p.contact_id))
    if (!stale.length) return
    enCours.current = true
    ;(async () => { for (const p of stale) { setMsg({ ok: true, text: `Calcul automatique des prix de ${p.raison_sociale || noms[p.contact_id] || 'technicien'}…` }); if (!(await recalculer(p, reg, communes))) echecs.current.add(p.contact_id) }
      setMsg({ ok: true, text: 'Prix à jour.' }) })().finally(() => { enCours.current = false; setTick((t) => t + 1) })
  }, [ready, communes, parts, reg, recalculer, tick]) // eslint-disable-line react-hooks/exhaustive-deps



  const cp = carte ? parts[carte] : null
  // Résumé d'une ligne : prix, carburant, plage horaire, zones — ce qui se règle dans « Modifier les paramètres »
  const resume = (p: Partenaire | undefined, c: ContactLite) => {
    if (c.type === TYPE_APPORTEUR) return `Apporteur d’affaires · ${commissionTexte(p?.reglages?.commission)}`
    if (!p) return 'Paramètres à compléter'
    const hh = (m: unknown) => (typeof m === 'number' ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : '')
    const pl = (p.reglages?.planning ?? {}) as Record<string, unknown>
    const carb = CARBURANTS.find((x) => x.key === p.reglages?.tarifs?.carburant)?.label
    return [c.type === 'Technicien' ? `${p.prix_min} € par pose` : `${p.prix_min} à ${p.prix_max} €`,
      p.reglages?.commission?.client_ramene != null ? `+ ${p.reglages.commission.client_ramene} € par client ramené` : '',
      carb ? `${carb}${p.reglages?.tarifs?.gazole != null ? ` à ${Number(p.reglages.tarifs.gazole).toFixed(2).replace('.', ',')} €/L` : ''}` : '', hh(pl.debutJour) && hh(pl.finJour) ? `${hh(pl.debutJour)} – ${hh(pl.finJour)}` : '',
      p.deps_exclus?.length ? `ne fait pas : ${p.deps_exclus.join(', ')}` : 'toute l’Île-de-France', p.adresse_depart ? `départ : ${p.adresse_depart}` : 'point de départ non renseigné'].filter(Boolean).join(' · ')
  }
  return (
    <div className="page">
      <header className="page-head"><div className="page-head-main"><Link className="back" to="/reglages">← Réglages</Link><h1>Tarifs partenaires</h1><p className="sub">Paramètres de chaque technicien (prix, carburant, horaires, zones), prix par commune, démo du planning et facturation</p></div></header>
      <nav className="tabs" aria-label="Sections">
        {([['partenaires', 'Techniciens'], ['planning', 'Démo planning'], ['facturation', 'Facturation']] as const).map(([k, l]) => <button key={k} className={onglet === k ? 'tab on' : 'tab'} onClick={() => setOnglet(k)}>{l}</button>)}
      </nav>
      {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.text}</p>}

      {onglet === 'partenaires' && (
        <main>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            <button type="button" className="btn primary" onClick={() => setNouveau(true)}>+ Ajouter un technicien</button>
            <button type="button" className="btn" onClick={() => setNouvelApporteur(true)} title="Quelqu’un qui ramène des clients avec son lien, sans être technicien">🤝 Ajouter un apporteur d’affaires</button>
          </div>
          {!ready ? <p className="muted">Chargement…</p> : contacts.length === 0 ? <div className="empty"><b>Aucun technicien</b>Clique sur « Ajouter un technicien » : identité et paramètres (lien et code envoyés par SMS) en une fois.</div> : (
            <div className="part-list">{contacts.map((c) => {
              const p = parts[c.id], pend = calc?.id === c.id
              const etat = c.type === 'Calibreur' || c.type === TYPE_APPORTEUR ? null : !p ? ['Paramètres à compléter', 'grey'] : !peutCalculer(p) ? ['Point de départ à renseigner', 'amber'] : !p.grille || grillePerimee(p, reg) ? ['Prix en cours de calcul', 'amber'] : ['Prix à jour', 'green']
              return (
                <div key={c.id} className="card part-card">
                  <div className="rdv-row"><div><b>{nomContact(c)}</b>{c.type === 'Technicien' ? <span className="muted small"> · interne</span> : c.type === 'Calibreur' ? <span className="muted small"> · calibreur</span> : c.type === TYPE_APPORTEUR ? <span className="chip blue" style={{ marginLeft: 6 }}>🤝 apporteur d’affaires</span> : ''}
                    <div className="muted small">{[c.telephone, c.email].filter(Boolean).join(' · ')}</div>
                    {c.type !== 'Calibreur' && <div className="muted small">{resume(p, c)}</div>}
                    {p?.grille_calculee_at && <div className="muted small">Prix calculés le {dateTimeFR(p.grille_calculee_at)}</div>}</div>
                    {etat && <span className={`chip ${etat[1]}`}>{etat[0]}</span>}</div>
                  {pend && <div className="bar"><i style={{ width: `${Math.round((calc?.f ?? 0) * 100)}%` }} /></div>}
                  <div className="actions">
                    <button className="btn primary" onClick={() => (c.type === TYPE_APPORTEUR ? setEditApporteur(c) : setEdit(c))}>{c.type === TYPE_APPORTEUR ? 'Modifier la commission' : 'Modifier les paramètres'}</button>
                    <button className="btn danger" disabled={!!creation} onClick={async () => {
                      if (suppression !== c.id) { setSuppression(c.id); return }
                      setSuppression(''); setCreation(c.id); setMsg(null)
                      // 1) le compte d'accès (Supabase) s'il existe ; 2) la fiche contact (la fiche partenaire part avec elle)
                      const pf = await supabase.from('profiles').select('id').eq('contact_id', c.id)
                      let avert = ''
                      for (const x of (pf.data ?? []) as { id: string }[]) {
                        const { data, error } = await supabase.functions.invoke('admin-users', { body: { action: 'delete_user', id: x.id } })
                        if (error) { let m = 'Suppression du compte impossible.'; try { const r = (error as { context?: Response } | null)?.context; if (r) m = ((await r.json()) as { error?: string }).error ?? m } catch { /* défaut */ } setCreation(''); return setMsg({ ok: false, text: m }) }
                        if (data?.desactive) avert = ' Son compte a un historique (dossiers, photos) : il est désactivé et conservé en base.'
                      }
                      const r = await supabase.from('contacts').delete().eq('id', c.id)
                      setCreation('')
                      if (r.error) return setMsg({ ok: false, text: 'Fiche non supprimée. Réessaie.' })
                      setMsg({ ok: true, text: `${nomContact(c)} supprimé.${avert}` }); await load()
                    }}>{suppression === c.id ? 'Confirmer la suppression ?' : 'Supprimer'}</button>
                    {suppression === c.id && <button className="btn" onClick={() => setSuppression('')}>Non</button>}
                    {!comptes.has(c.id) && <button className="btn" disabled={!!creation || !c.email} title={c.email ? 'Crée son compte : il reçoit un e-mail avec un accès provisoire' : 'Renseigne d’abord son e-mail dans Contacts'} onClick={async () => {
                      setCreation(c.id); setMsg(null)
                      const r = await creerOuLierCompte({ email: c.email!, nom: nomContact(c), role: c.type === 'Calibreur' ? 'calibreur' : 'technicien', contactId: c.id })
                      setMsg({ ok: r.ok, text: r.texte }); await load(); setCreation('')
                    }}>{creation === c.id ? 'Création…' : 'Créer son compte d’accès'}</button>}
                    {!comptes.has(c.id) && <span className="chip amber" title="Sans compte d’accès, on ne peut pas lui attribuer de rendez-vous">Pas de compte d’accès</span>}
                    {c.type !== 'Calibreur' && c.type !== TYPE_APPORTEUR && <button className="btn" disabled={!p?.grille} title={!p?.grille ? 'Les prix se calculent dès que le point de départ est renseigné' : undefined} onClick={() => setCarte(carte === c.id ? null : c.id)}>{carte === c.id ? 'Fermer la simulation' : 'Simuler un prix'}</button>}
                    {c.type !== 'Calibreur' && <button className="btn" onClick={() => (lien?.id === c.id ? setLien(null) : void lienApporteur(c))} title="Lien à lui envoyer : il y enregistre un nouveau client (identité, avis d’impôt, assurance) qui entre directement dans les dossiers">🤝 Lien d’apporteur d’affaires</button>}
                  </div>
                  {lien?.id === c.id && (() => {
                    const texte = `Bonjour, voici ton lien d’apporteur d’affaires Eco Habitat : ${lien.url}\nÀ ouvrir sur ton téléphone pour enregistrer un nouveau client : prénom, nom, téléphone, e-mail, photo de l’avis d’impôt et de l’assurance. Il entre directement dans nos dossiers, rattaché à toi.`
                    return (
                      <div className="lien-box" role="status">
                        <b>Lien d’apporteur d’affaires de {nomContact(c)}</b>
                        <input readOnly value={lien.url} className="mono" onFocus={(e) => e.target.select()} aria-label="Lien d’apporteur d’affaires" />
                        <p className="muted small">{lien.copie ? 'Copié dans le presse-papiers. ' : ''}Chaque client enregistré par ce lien entre dans Dossiers au statut « Nouveau », rattaché à {nomContact(c)} (commission client ramené).</p>
                        <div className="lien-actions">
                          <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(lien.url); setLien({ ...lien, copie: true }) } catch { setMsg({ ok: false, text: 'Copie impossible : sélectionne le lien et copie-le.' }) } }}>Copier</button>
                          {c.telephone && <a className="btn" href={`sms:${c.telephone.replace(/\s/g, '')}?&body=${encodeURIComponent(texte)}`}>Envoyer par SMS</a>}
                          {c.email && <a className="btn" href={`mailto:${c.email}?subject=${encodeURIComponent('Ton lien d’apporteur d’affaires Eco Habitat')}&body=${encodeURIComponent(texte)}`}>Envoyer par e-mail</a>}
                          <a className="btn" href={lien.url} target="_blank" rel="noopener">Ouvrir</a>
                          <button className="btn" onClick={() => setLien(null)}>Fermer</button>
                        </div>
                      </div>
                    )
                  })()}
                </div>)
            })}</div>)}
          {cp && communes && <Suspense fallback={<p className="muted">Chargement de la carte…</p>}>
            <TarifMap partenaire={cp} communes={communes} reglages={reg} busy={calc?.id === cp.contact_id} onClose={() => setCarte(null)}
              onMoveDepart={async (lat, lon) => {
                const { data, error } = await supabase.from('partenaires_tarif').update({ depart_lat: lat, depart_lon: lon, adresse_depart: `Point choisi sur la carte (${lat.toFixed(4)}, ${lon.toFixed(4)})` }).eq('contact_id', cp.contact_id).select('*').single()
                if (error || !data) return setMsg({ ok: false, text: 'Déplacement non enregistré.' })
                await recalculer(data as Partenaire, reg, communes)
              }} /></Suspense>}
          <p className="hint">Les prix par commune se calculent tout seuls dans ton navigateur dès qu’un paramètre change (quelques secondes par technicien).</p>
        </main>)}

      {/* L'onglet « Réglages » (carburant, circulation, montée du prix, météo, planning généraux) a été retiré : tout se règle par technicien
          dans « Modifier les paramètres ». Les valeurs générales enregistrées restent les valeurs par défaut du moteur. */}

      {onglet === 'planning' && (!communes ? <p className="muted">Chargement…</p> : <main><DemoPlanning communes={communes} reglages={reg} planning={plan} /></main>)}

      {onglet === 'facturation' && <Facturation noms={noms} />}
      {(nouvelApporteur || editApporteur) && <ApporteurForm contact={editApporteur ?? undefined} partenaire={editApporteur ? parts[editApporteur.id] ?? null : null} onClose={() => { setNouvelApporteur(false); setEditApporteur(null) }}
        onDone={(m, c) => { setNouvelApporteur(false); setEditApporteur(null); setMsg({ ok: m.ok, text: m.texte }); void load().then(() => { if (c) void lienApporteur(c) }) }} />}
      {(nouveau || edit) && <TechnicienForm contact={edit ?? undefined} partenaire={edit ? parts[edit.id] ?? null : null} reglages={reg} onClose={() => { setNouveau(false); setEdit(null) }}
        onDone={(m, p) => { setNouveau(false); setEdit(null); setMsg({ ok: m.ok, text: m.texte }); if (p) { echecs.current.delete(p.contact_id); setParts((x) => ({ ...x, [p.contact_id]: p })) } void load() }} />}   {/* prix absents ou périmés : recalculés par la détection ci-dessus */}
    </div>)
}
