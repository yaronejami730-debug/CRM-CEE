import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { nomType, TEXTE_PASTILLE, type Pastille } from './attestation'
import { listerTout, lireReglagesCadeauxBase } from './service'
import { REGLAGES_CADEAUX_DEFAUT, type PieceRow, type ReglagesCadeaux } from './types'
import { SANS_DATE, alerteSeuil, beneficiaires, dansExercice, exercice, exercicesListe, lignesSuivi, regrouperParMois, repartitionMontants, separerLignes, totalExercice, type GroupeMois, type LigneSuivi } from './suivi'
import { csvCadeaux, zipPacks } from './exportCadeaux'
import { enregistrer } from '../tech/zipPhotos'
import { eur } from '../lib/validators'
import './page-cadeaux.css'

// Cadeaux (16/12/2026, demande du propriétaire) : suivi comptable des avantages commerciaux remis aux clients. Administrateur seulement
// (route gardée par AdminOnly ; tables cadeau_avantages / cadeau_pieces réservées à l'admin, SQL 169).
// Par exercice : total avec alerte au seuil des réglages (3 000 € par défaut), tableau par mois (dossier, client, type, valeur, date de remise,
// état de la preuve), liste nominative des bénéficiaires, nombre de clients par montant de cadeau, export CSV et ZIP des packs comptables.
// 17/12/2026 (relecture) : la page compte et exporte ce qui a été ATTESTÉ. Valeurs de la dernière attestation (pastille orange « modifiée
// depuis vN » si la saisie du dossier a changé depuis). Un avantage sans attestation (cadeau seulement prévu, choisi dans la marge par
// exemple) n'est pas remis : listé à part, « À remettre (sans attestation) », hors total, alerte, bénéficiaires, répartition, CSV et ZIP.

const jourParis = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
const dateFr = (j: string) => (/^\d{4}-\d{2}-\d{2}$/.test(j) ? `${j.slice(8, 10)}/${j.slice(5, 7)}/${j.slice(0, 4)}` : '—')
const CHIP: Record<Pastille, string> = { gris: 'chip grey', orange: 'chip amber', vert: 'chip green' }
const ERR = (m: string) => (/row-level|permission|42501/i.test(m) ? 'Réservé à l’administrateur.' : /cadeau_avantages|cadeau_pieces|does not exist|schema cache/i.test(m) ? 'Le fichier SQL 169 n’est pas encore appliqué.' : m || 'Lecture impossible.')
const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`

interface Donnees { lignes: LigneSuivi[]; pieces: PieceRow[]; reglages: ReglagesCadeaux }

export default function PageCadeaux() {
  const [d, setD] = useState<Donnees | null>(null), [erreur, setErreur] = useState<string | null>(null)
  const [choix, setChoix] = useState<string | null>(null)   // début (du) de l'exercice choisi ; null = celui du jour
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [zip, setZip] = useState<{ fait: number; total: number } | null>(null), [alertesZip, setAlertesZip] = useState<string[]>([])
  const auj = jourParis()

  const charger = async () => {
    setErreur(null)
    try {
      const [t, r] = await Promise.all([listerTout(), lireReglagesCadeauxBase().catch(() => REGLAGES_CADEAUX_DEFAUT)])
      setD({ lignes: lignesSuivi(t.avantages, t.pieces), pieces: t.pieces, reglages: r })
    } catch (e) { setErreur(ERR(e instanceof Error ? e.message : String(e))) }
  }
  useEffect(() => { void charger() }, [])

  // 17/12/2026 : remis = attestés (comptés) ; aRemettre = sans attestation (listés à part, jamais comptés)
  const { remis, aRemettre } = useMemo(() => separerLignes(d?.lignes ?? []), [d])
  const exercices = useMemo(() => (d ? exercicesListe(remis, d.reglages.debutExercice, auj) : []), [d, remis, auj])
  const ex = exercices.find((e) => e.du === choix) ?? exercice(auj, d?.reglages.debutExercice ?? 1)
  const v = useMemo(() => {
    const lignes = remis.filter((l) => dansExercice(l.dateRemise, ex))
    const total = totalExercice(lignes, ex)
    return {
      lignes, total, groupes: regrouperParMois(lignes), benef: beneficiaires(lignes), repart: repartitionMontants(lignes),
      sansDate: remis.filter((l) => !l.dateRemise), completes: lignes.filter((l) => l.pastille === 'vert').length,
      modifiees: lignes.filter((l) => l.modifiee).length,
      alerte: alerteSeuil(total, d?.reglages.seuilAlerte ?? REGLAGES_CADEAUX_DEFAUT.seuilAlerte),
    }
  }, [d, remis, ex.du]) // eslint-disable-line react-hooks/exhaustive-deps

  if (erreur) return (
    <div className="page"><Tete /><main className="cx">
      <p className="error" role="alert">{erreur}</p>
      <button type="button" className="btn" style={{ width: 'auto', justifySelf: 'start' }} onClick={() => void charger()}>Réessayer</button>
    </main></div>)
  if (!d) return <div className="page"><Tete /><p className="muted" role="status">Chargement…</p></div>

  const seuil = d.reglages.seuilAlerte
  const maxClients = Math.max(1, ...v.repart.map((r) => r.clients))

  function exporterCsv() {
    setMsg(null)
    void enregistrer(new Blob([csvCadeaux(v.lignes)], { type: 'text/csv;charset=utf-8' }), `Cadeaux - ${ex.libelle}.csv`)
  }
  async function exporterZip() {
    if (zip) return
    setMsg(null); setAlertesZip([]); setZip({ fait: 0, total: v.lignes.length })
    try {
      const r = await zipPacks(v.lignes, d!.pieces, { onProgres: (fait, total) => setZip({ fait, total }) })
      const alertes = [...r.erreurs, ...r.sansPiece.map((s) => `${s} : aucune pièce (pas de pack)`)]
      setAlertesZip(alertes)
      if (!r.packs) { setMsg({ ok: false, t: 'Aucun pack à mettre dans le ZIP : générez d’abord les attestations dans l’onglet Marge des dossiers.' }); return }
      await enregistrer(new Blob([r.zip as BlobPart], { type: 'application/zip' }), `Packs comptables cadeaux - ${ex.libelle}.zip`)
      setMsg({ ok: true, t: `ZIP prêt : ${pluriel(r.packs, 'pack')} comptable${r.packs > 1 ? 's' : ''}${alertes.length ? `, ${pluriel(alertes.length, 'point')} à vérifier ci-dessous` : ''}.` })
    } catch (e) {
      setMsg({ ok: false, t: `ZIP impossible : ${e instanceof Error ? e.message : 'erreur inconnue'}. Réessayez.` })
    } finally { setZip(null) }
  }

  return (
    <div className="page">
      <Tete />
      <main className="cx">
        {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.t}</p>}

        <section className="panel cx-panel">
          <div className="cx-tete">
            <div><h2 className="ph">{ex.libelle}</h2><p className="cx-periode">du {dateFr(ex.du)} au {dateFr(ex.au)} · date de remise au client</p></div>
            {exercices.length > 1 && <span className="mg-seg large" role="group" aria-label="Exercice">
              {exercices.map((e) => <button key={e.du} type="button" className={e.du === ex.du ? 'on' : ''} aria-pressed={e.du === ex.du} onClick={() => setChoix(e.du)}>{e.libelle.replace('Exercice ', '')}</button>)}
            </span>}
          </div>
          {v.alerte.niveau === 'depasse' && <p className="mg-alerte" role="alert">⚠ Total des avantages de l’exercice : {eur(v.total)}, {v.alerte.ecart > 0 ? `au-dessus du seuil d’alerte de ${eur(seuil)} (+ ${eur(v.alerte.ecart)})` : `seuil d’alerte de ${eur(seuil)} atteint`}.</p>}
          {v.alerte.niveau === 'proche' && <p className="mg-info">Total des avantages de l’exercice : {eur(v.total)}, à {eur(-v.alerte.ecart)} du seuil d’alerte de {eur(seuil)}.</p>}
          <div className="mg-chiffres cx-chiffres">
            <div><span>Total de l’exercice</span><b className={v.alerte.niveau === 'depasse' ? 'cx-alerte' : ''}>{eur(v.total)}</b><small>TTC · seuil d’alerte {eur(seuil)}</small></div>
            <div><span>Avantages remis</span><b>{v.lignes.length}</b></div>
            <div><span>Bénéficiaires</span><b>{v.benef.length}</b></div>
            <div><span>Preuves complètes</span><b className={v.lignes.length && v.completes === v.lignes.length ? 'pos' : ''}>{v.completes} / {v.lignes.length}</b><small>pastille verte</small></div>
          </div>
          <div className="cx-actions">
            <button type="button" className="btn" disabled={!v.lignes.length} onClick={exporterCsv}>Export CSV</button>
            <button type="button" className="btn primary" disabled={!v.lignes.length || !!zip} onClick={() => void exporterZip()}>{zip ? 'ZIP en cours…' : 'ZIP des packs'}</button>
            {zip && <span className="cx-progres" role="status"><i><b style={{ width: `${zip.total ? (zip.fait / zip.total) * 100 : 0}%` }} /></i>{zip.fait} / {zip.total}</span>}
          </div>
          <p className="muted small" style={{ margin: 0 }}>Export de l’exercice affiché : avantages attestés seulement, avec le type, la valeur et la date de leur dernière attestation. Pack comptable = facture du dossier + dernière attestation + preuves de remise, en un seul PDF par avantage, rangé par mois.</p>
          {v.modifiees > 0 && <p className="mg-info">{pluriel(v.modifiees, 'avantage')} modifié{v.modifiees > 1 ? 's' : ''} depuis la dernière attestation (pastille « modifiée depuis v… ») : les chiffres affichés et exportés restent ceux de l’attestation. Régénérez-la dans l’onglet Marge du dossier si le cadeau remis a changé.</p>}
          {alertesZip.length > 0 && <ul className="cx-erreurs">{alertesZip.map((a, i) => <li key={i}>{a}</li>)}</ul>}
        </section>

        <section className="panel cx-panel">
          <h2 className="ph">Avantages par mois</h2>
          {!v.lignes.length ? <p className="cx-vide">Aucun avantage remis pendant cet exercice.</p> : <TableMois groupes={v.groupes} total={v.total} />}
        </section>

        {v.sansDate.length > 0 && <section className="panel cx-panel">
          <h2 className="ph">{SANS_DATE} <span className="muted small">({v.sansDate.length})</span></h2>
          <p className="muted small" style={{ margin: 0 }}>Date de remise à saisir dans l’onglet Marge du dossier : ces avantages ne comptent dans aucun exercice.</p>
          <TableMois groupes={regrouperParMois(v.sansDate)} sansTitre />
        </section>}

        {aRemettre.length > 0 && <section className="panel cx-panel">
          <h2 className="ph">À remettre (sans attestation) <span className="muted small">({aRemettre.length})</span></h2>
          <p className="muted small" style={{ margin: 0 }}>Cadeau prévu dans l’onglet Marge, sans attestation générée. Il ne compte ni dans le total de l’exercice, ni dans l’alerte, ni dans les bénéficiaires, ni dans l’export. Une fois le cadeau remis, générez l’attestation dans l’onglet Marge du dossier.</p>
          <TableMois groupes={regrouperParMois(aRemettre)} sansTitre libelleDate="Date prévue" />
        </section>}

        <section className="panel cx-panel">
          <h2 className="ph">Bénéficiaires <span className="muted small">({v.benef.length})</span></h2>
          {!v.benef.length ? <p className="cx-vide">Aucun bénéficiaire pendant cet exercice.</p> : (
            <div className="cx-defile"><table className="cx-table cx-cartes">
              <thead><tr><th>Client</th><th className="cx-num">Avantages</th><th className="cx-num">Total TTC</th><th>Dossiers</th></tr></thead>
              <tbody>{v.benef.map((b, i) => <tr key={i} className="cx-ligne">
                <td data-label="Client"><b>{b.client}</b></td>
                <td data-label="Avantages" className="cx-num">{b.nombre}</td>
                <td data-label="Total TTC" className="cx-num"><b>{eur(b.total)}</b></td>
                <td data-label="Dossiers"><span className="cx-dossiers">{b.dossiers.map((x, k) => <Dossier key={k} id={x.id} numero={x.numero} />)}</span></td>
              </tr>)}</tbody>
            </table></div>)}
        </section>

        <section className="panel cx-panel">
          <h2 className="ph">Nombre de clients par montant de cadeau</h2>
          {!v.repart.length ? <p className="cx-vide">Aucun montant pendant cet exercice.</p> : (
            <div className="cx-barres" role="list">{v.repart.map((r) => <div key={r.montant} role="listitem">
              <span>{eur(r.montant)}</span><i style={{ width: `${(r.clients / maxClients) * 100}%` }} /><b>{pluriel(r.clients, 'client')}</b>
            </div>)}</div>)}
        </section>
      </main>
    </div>
  )
}

function Tete() {
  return (
    <header className="page-head"><div className="page-head-main"><h1>Cadeaux</h1>
      <p className="sub">Avantages commerciaux remis aux clients : attestations, preuves de remise, export pour le comptable. <Link className="link" to="/reglages/marge">Réglages › Rentabilité</Link> (seuil d’alerte, début d’exercice, signataire).</p>
    </div></header>)
}

function Dossier({ id, numero }: { id: string | null; numero: string | null }) {
  if (id) return <Link to={`/dossiers/${id}`}>{numero ?? 'Dossier'}</Link>
  return <span>{numero ?? '—'}<span className="cx-supprime">dossier supprimé</span></span>
}

function TableMois({ groupes, total, sansTitre, libelleDate = 'Date de remise' }: { groupes: GroupeMois[]; total?: number; sansTitre?: boolean; libelleDate?: string }) {
  return (
    <div className="cx-defile"><table className="cx-table cx-cartes">
      <thead><tr><th>Dossier</th><th>Client</th><th>Type</th><th className="cx-num">Valeur TTC</th><th>{libelleDate}</th><th>Preuve</th></tr></thead>
      {groupes.map((g) => <tbody key={g.cle}>
        {!sansTitre && <tr className="cx-mois"><th colSpan={6} scope="colgroup">{g.libelle}</th></tr>}
        {g.lignes.map((l) => <tr key={l.avantageId} className="cx-ligne">
          <td data-label="Dossier"><Dossier id={l.dossierId} numero={l.dossierNumero} /></td>
          <td data-label="Client">{l.client || '—'}</td>
          <td data-label="Type">{nomType(l.type) || '—'}</td>
          <td data-label="Valeur TTC" className="cx-num">{eur(l.valeur)}</td>
          <td data-label={libelleDate}>{dateFr(l.dateRemise)}</td>
          <td data-label="Preuve"><span className="cx-preuve"><span className={CHIP[l.pastille]}>{TEXTE_PASTILLE[l.pastille]}</span>{l.version != null && <span className="cx-version" title={`Attestation version ${l.version}`}>v{l.version}</span>}
            {l.modifiee && l.version != null && <span className="chip amber cx-modifiee" title="Le type, la valeur ou la date de remise du dossier a changé depuis cette attestation : les chiffres affichés sont ceux de l’attestation. Régénérez-la dans l’onglet Marge si le cadeau remis a changé.">modifiée depuis v{l.version}</span>}
            {l.ibanEnBase && <span className="chip amber" title="L’IBAN chiffré du client est encore dans la base active : une fois le virement fait, retirez-le dans l’onglet Marge du dossier.">IBAN encore en base</span>}</span></td>
        </tr>)}
        {!sansTitre && <tr className="cx-sous"><td colSpan={3}>Sous-total {g.libelle} ({g.lignes.length})</td><td className="cx-num">{eur(g.total)}</td><td colSpan={2} /></tr>}
      </tbody>)}
      {total != null && <tfoot><tr><td colSpan={3}>Total de l’exercice</td><td className="cx-num">{eur(total)}</td><td colSpan={2} /></tr></tfoot>}
    </table></div>)
}
