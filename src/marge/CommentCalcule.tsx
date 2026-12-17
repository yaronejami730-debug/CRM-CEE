import type { calculerDossier, Dossier as Saisie } from './moteur-marge'

// « Comment c'est calculé » (30/11/2026) : l'explication la plus simple possible, en 4 étapes, avec les vrais chiffres du dossier.
// 1. ce qu'on a facturé (HT) ; 2. ce que ça nous a coûté (HT), ligne par ligne, avec la raison ; 3. la marge = 1 − 2 ;
// 4. la TVA (pas à nous) : collectée − récupérée ; puis la vérification avec l'argent réellement encaissé et payé.
const eur = (n: number) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
const ht = (m?: { valeur: number; mode: 'HT' | 'TTC' }) => (!m ? 0 : m.mode === 'HT' ? m.valeur : m.valeur / 1.2)

export default function CommentCalcule({ s, r, tr, franchise, deduite }: {
  s: Partial<Saisie>; r: ReturnType<typeof calculerDossier>
  tr: { encaisse: number; verreTTC: number; tech: number; calib: number; autres: number; cadeau: number; reste: number; juste: boolean }
  franchise: number; deduite: boolean
}) {
  const remise = !!s.franchiseEnRemise && franchise > 0
  const perdue = !s.franchiseEnRemise && (s.franchise ?? 0) > 0
  const verreHT = ht(s.verreAchat)
  const pourquoi: Record<string, string> = {
    'Pare-brise (achat)': `payé ${eur(verreHT * 1.2)} TTC chez VSF ; la TVA de ${eur(verreHT * 0.2)} est récupérée, donc le vrai coût est le HT`,
    Technicien: s.technicienAvecTVA ? 'facture avec TVA : TVA récupérée, le coût est le HT' : 'micro-entrepreneur sans TVA : ce qu’on lui paie est le coût',
    'Calibrage (sous-traitant)': 'TVA récupérée, le coût est le HT',
    'Gestion réseau': 'TVA récupérée, le coût est le HT',
    // 10/12/2026 : plus de ligne « Lead » (l'acquisition n'entre jamais dans la marge du dossier) ; colle du technicien à part
    'Colle (technicien)': s.technicienAvecTVA ? 'facturée en plus par le technicien, TVA récupérée : le coût est le HT' : 'facturée en plus par le technicien (sans TVA), plafonnée par son contrat',
    'Autres coûts': 'TVA récupérée, le coût est le HT',
    Cadeau: s.cadeauSansTVA ? 'chèque cadeau : pas de TVA, le montant payé est le coût' : r.cadeauTVARecuperable ? 'cadeau de 73 € TTC ou moins : TVA récupérée' : 'cadeau de plus de 73 € TTC : TVA non récupérable, le coût est le TTC',
    'Franchise non encaissée': 'le client ne la paie pas mais la TVA reste due : on perd le montant TTC entier',
  }
  const couts = r.lignesCouts.filter((l) => l.coutHT > 0)
  return (
    <div className="mg-detail cc">
      <p className="muted small">Règle : tout se compte <b>hors taxe</b>. La TVA n’est pas à nous : on la collecte sur ce qu’on vend, on récupère celle payée sur ce qu’on achète, on reverse la différence.</p>

      <div className="cc-etape"><b>1. Ce qu’on a facturé</b>
        <div className="cc-l"><span>Facture {eur(r.factureTTC)} TTC{remise ? ' (franchise déduite)' : ''} ÷ 1,2</span><b>{eur(r.factureHT)} HT</b></div>
        {deduite && franchise > 0 && <small className="muted">La facture à l’assurance enlevait la franchise : on la rajoute ({eur(franchise)} TTC), puisque le client la paie.</small>}
        {remise && <small className="muted">Franchise offerte en remise : − {eur(franchise / 1.2)} HT déjà retirés du facturé (pas de TVA dessus).</small>}
      </div>

      <div className="cc-etape"><b>2. Ce que ça nous a coûté</b>
        {couts.map((l) => <div key={l.libelle}><div className="cc-l"><span>− {l.libelle}</span><b>{eur(l.coutHT)}</b></div>
          {pourquoi[l.libelle] && <small className="muted">{pourquoi[l.libelle]}</small>}</div>)}
        <div className="cc-l cc-total"><span>Total des coûts</span><b>{eur(r.coutTotalHT)} HT</b></div>
      </div>

      <div className="cc-etape cc-marge"><b>3. Ce qu’il nous reste = la marge</b>
        <div className="cc-l"><span>{eur(r.factureHT)} − {eur(r.coutTotalHT)}</span><b>{eur(r.margeHT)} HT</b></div>
      </div>

      <div className="cc-etape"><b>4. La TVA (pas à nous, à reverser aux impôts)</b>
        <div className="cc-l"><span>TVA encaissée sur la facture (20 % de {eur(r.factureHT)})</span><b>{eur(r.tva.collectee)}</b></div>
        <div className="cc-l"><span>− TVA payée sur nos achats, qu’on récupère</span><b>{eur(r.tva.deductible)}</b></div>
        <div className="cc-l cc-total"><span>= TVA à reverser</span><b>{eur(r.tva.aReverser)}</b></div>
        <small className="muted">Exemple : acheté 100 € HT, revendu 200 € HT → 40 € encaissés − 20 € payés = 20 € à reverser.</small>
      </div>

      <div className="cc-etape"><b>Vérification avec l’argent réel</b>
        <div className="cc-l"><span>Argent encaissé{perdue ? ' (sans la franchise non payée)' : ''}</span><b>{eur(tr.encaisse)}</b></div>
        <div className="cc-l"><span>− Pare-brise payé TTC</span><b>{eur(tr.verreTTC)}</b></div>
        {tr.tech > 0 && <div className="cc-l"><span>− Technicien payé</span><b>{eur(tr.tech)}</b></div>}
        {tr.calib > 0 && <div className="cc-l"><span>− Calibrage payé TTC</span><b>{eur(tr.calib)}</b></div>}
        {tr.autres > 0 && <div className="cc-l"><span>− Réseau et autres coûts payés TTC</span><b>{eur(tr.autres)}</b></div>}
        {tr.cadeau > 0 && <div className="cc-l"><span>− Cadeau payé</span><b>{eur(tr.cadeau)}</b></div>}
        <div className="cc-l"><span>− TVA reversée</span><b>{eur(r.tva.aReverser)}</b></div>
        <div className="cc-l cc-total"><span>= Ce qui reste vraiment en caisse</span><b>{eur(tr.juste ? r.margeHT : tr.reste)} {tr.juste ? '✓' : '✕'}</b></div>
        <small className="muted">{tr.juste ? 'Même chiffre que la marge : le calcul est juste.' : 'Différent de la marge : un montant est mal saisi (HT / TTC).'}</small>
      </div>
    </div>
  )
}
