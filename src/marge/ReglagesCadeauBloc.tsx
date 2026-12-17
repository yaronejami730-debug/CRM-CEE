import { coutReference, NOM_MODE, type Cadeau, type ReglagesCadeau } from './cadeau'
import type { ReglagesDevis } from '../../supabase/functions/devis-optimise/lib'

// Réglages › Rentabilité (30/11/2026) : règle des 500 € (cible, minimum, seuil d'alerte, fenêtre), plafonds par palier, mode rattrapage,
// catalogue des cadeaux (prix relevés → coût de référence = moyenne arrondie à l'euro supérieur), plafonds de l'optimisation du devis.
const nb = (s: string) => { const n = Number(String(s).replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0 }
const Num = ({ v, set, unite = '€' }: { v: number; set: (n: number) => void; unite?: string }) => (
  <span className="mg-saisie"><input defaultValue={String(v).replace('.', ',')} inputMode="decimal" onChange={(e) => set(nb(e.target.value))} onFocus={(e) => e.target.select()} /><b className="mg-u">{unite}</b></span>)

export default function ReglagesCadeauBloc({ c, setC, d, setD }: { c: ReglagesCadeau; setC: (c: ReglagesCadeau) => void; d: ReglagesDevis; setD: (d: ReglagesDevis) => void }) {
  const majCadeau = (i: number, p: Partial<Cadeau>) => setC({ ...c, catalogue: c.catalogue.map((x, k) => (k === i ? { ...x, ...p } : x)) })
  return (
    <>
      <section className="mg-bloc">
        <h3>Cadeau client : règle des 500 €</h3>
        <p className="muted small">Le cadeau se calcule sur ce qui dépasse la cible : budget = marge de référence − cible ; cadeau max = le plus petit entre le budget et le plafond du palier, jamais sous le minimum.</p>
        <div className="mg-grille">
          <label className="mg-champ"><span>Marge cible par dossier</span><Num v={c.margeCible} set={(n) => setC({ ...c, margeCible: n })} /></label>
          <label className="mg-champ"><span>Cadeau minimum garanti</span><Num v={c.cadeauMinimum} set={(n) => setC({ ...c, cadeauMinimum: n })} /></label>
          <label className="mg-champ"><span>Seuil d’alerte (marge après cadeau)</span><Num v={c.seuilAlerte} set={(n) => setC({ ...c, seuilAlerte: n })} /></label>
          <label className="mg-champ"><span>Moyenne sur les derniers dossiers posés</span><Num v={c.fenetreMoyenne} set={(n) => setC({ ...c, fenetreMoyenne: Math.max(1, Math.round(n)) })} unite="dossiers" /></label>
        </div>
        <h3>Plafonds du cadeau</h3>
        <div className="rc-table">{c.plafonds.map((p, i) => (
          <div key={i} className="rc-ligne"><span>Marge de référence à partir de</span><Num v={p.margeMin} set={(n) => setC({ ...c, plafonds: c.plafonds.map((x, k) => (k === i ? { ...x, margeMin: n } : x)) })} />
            <span>→ plafond</span><Num v={p.plafond} set={(n) => setC({ ...c, plafonds: c.plafonds.map((x, k) => (k === i ? { ...x, plafond: n } : x)) })} /></div>))}</div>
        <h3>Mode rattrapage</h3>
        <div className="rc-table">{c.rattrapage.map((t, i) => (
          <div key={i} className="rc-ligne"><span>{NOM_MODE[t.mode]} : moyenne à partir de</span><Num v={t.moyenneMin} set={(n) => setC({ ...c, rattrapage: c.rattrapage.map((x, k) => (k === i ? { ...x, moyenneMin: n } : x)) })} />
            <span>→ cible du dossier</span><Num v={t.cible} set={(n) => setC({ ...c, rattrapage: c.rattrapage.map((x, k) => (k === i ? { ...x, cible: n } : x)) })} /></div>))}</div>
      </section>

      <section className="mg-bloc">
        <h3>Catalogue des cadeaux <span className="muted small">(prix TTC, TVA non récupérée)</span></h3>
        {c.catalogue.map((k, i) => {
          const ref = coutReference(k)
          return (
            <div key={k.id} className={`rc-cadeau${k.actif ? '' : ' off'}`}>
              <div className="rc-cadeau-tete">
                <label className="mg-case"><input type="checkbox" checked={k.actif} onChange={(e) => majCadeau(i, { actif: e.target.checked })} /> <b>{k.nom}</b></label>
                <span className="rc-ref">{ref == null ? 'aucun prix : inactif' : `référence ${ref} €`}</span>
              </div>
              {k.prix.map((p, j) => (
                <div key={j} className="rc-prix">
                  <input className="rc-ens" defaultValue={p.enseigne} placeholder="Enseigne" onChange={(e) => majCadeau(i, { prix: k.prix.map((x, m) => (m === j ? { ...x, enseigne: e.target.value } : x)) })} />
                  <Num v={p.prixTTC} set={(n) => majCadeau(i, { prix: k.prix.map((x, m) => (m === j ? { ...x, prixTTC: n } : x)) })} unite="TTC" />
                  <label className="mg-case"><input type="checkbox" checked={p.promo} onChange={(e) => majCadeau(i, { prix: k.prix.map((x, m) => (m === j ? { ...x, promo: e.target.checked } : x)) })} /> promo</label>
                  <button type="button" className="mg-lien" onClick={() => majCadeau(i, { prix: k.prix.filter((_, m) => m !== j) })}>Retirer</button>
                </div>))}
              <div className="rc-actions">
                <button type="button" className="mg-lien" onClick={() => majCadeau(i, { prix: [...k.prix, { enseigne: '', prixTTC: 0, date: new Date().toISOString().slice(0, 10), promo: false }] })}>＋ Ajouter un prix relevé</button>
                <label className="mg-champ rc-jour"><span>Prix du jour (promo)</span><Num v={k.prixDuJour ?? 0} set={(n) => majCadeau(i, { prixDuJour: n > 0 ? n : null })} unite="TTC" /></label>
              </div>
            </div>)
        })}
        <button type="button" className="btn" onClick={() => { const nom = window.prompt('Nom du cadeau'); if (nom?.trim()) setC({ ...c, catalogue: [...c.catalogue, { id: `c_${c.catalogue.length}_${nom.trim().toLowerCase().replace(/\W+/g, '_')}`, nom: nom.trim(), actif: true, prix: [] }] }) }}>＋ Ajouter un cadeau</button>
      </section>

      <section className="mg-bloc">
        <h3>Optimisation du devis : plafonds</h3>
        <div className="mg-grille">
          <label className="mg-champ"><span>Taux horaire maximum</span><Num v={d.tauxHoraireMax} set={(n) => setD({ ...d, tauxHoraireMax: n })} unite="HT/h" /></label>
          <label className="mg-champ"><span>Forfait déplacement</span><Num v={d.forfaitDeplacement} set={(n) => setD({ ...d, forfaitDeplacement: n })} unite="HT" /></label>
          <label className="mg-champ"><span>Petites fournitures</span><Num v={d.petitesFournitures} set={(n) => setD({ ...d, petitesFournitures: n })} unite="HT" /></label>
          <label className="mg-champ"><span>Recyclage du vitrage</span><Num v={d.recyclage} set={(n) => setD({ ...d, recyclage: n })} unite="HT" /></label>
          <label className="mg-champ"><span>Calibrage ADAS</span><Num v={d.calibrageADAS} set={(n) => setD({ ...d, calibrageADAS: n })} unite="HT" /></label>
        </div>
      </section>
    </>
  )
}
