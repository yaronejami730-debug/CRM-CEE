// Questions de qualification CEE posées au téléphone par le télépro (17/12/2026), dans l'ordre de l'appel.
// La catégorie de revenus s'affiche dès que le RFR, le nombre de personnes et la commune sont connus (barème 2026, supabase/functions/_shared/cee.ts).
import { Choix, OuiNon } from '../ui/Choix'
import { BAREME_VALIDITE, blocages, categorie, CATEGORIE_LABEL, CHAUFFAGES, plafond, RADIATEURS, resume, type Qualif, type Zone } from '../../supabase/functions/_shared/cee'

const num = (v: string): number | null => { const n = Number(v.replace(/\s/g, '').replace(',', '.')); return v.trim() && Number.isFinite(n) ? n : null }

export default function QualifCee({ q, zone, disabled, onChange }: { q: Qualif; zone: Zone | null; disabled?: boolean; onChange: (q: Qualif) => void }) {
  const set = <K extends keyof Qualif>(k: K, v: Qualif[K]) => onChange({ ...q, [k]: v })
  const r = resume(q, zone), bl = blocages(q)
  const champ = (k: 'surface_m2' | 'pieces_vie' | 'hauteur_plafond' | 'nb_personnes' | 'rfr', label: string, o: { suffixe?: string; placeholder?: string; decimal?: boolean } = {}) => (
    <label className="qc-num">{label}
      <span className="qc-num-l">
        <input inputMode={o.decimal ? 'decimal' : 'numeric'} value={q[k] ?? ''} placeholder={o.placeholder} disabled={disabled} onChange={(e) => set(k, num(e.target.value))} />
        {o.suffixe && <span className="muted">{o.suffixe}</span>}
      </span>
    </label>
  )
  return (
    <div className="qc">
      <h2 style={{ marginTop: 18 }}>Qualification du logement</h2>
      <div className="qc-q"><b>1. Est-ce une maison individuelle ?</b><OuiNon<boolean> label="Maison individuelle" vOui={true} vNon={false} valeur={q.maison_individuelle} disabled={disabled} onChange={(v) => set('maison_individuelle', v)} /></div>
      <div className="qc-q"><b>2. Maison classée ou en périmètre Bâtiments de France ?</b><OuiNon<boolean> label="Bâtiments de France" vOui={true} vNon={false} valeur={q.batiment_france} disabled={disabled} onChange={(v) => set('batiment_france', v)} /></div>
      <div className="qc-q"><b>3. Construite il y a plus de 15 ans ?</b><OuiNon<boolean> label="Plus de 15 ans" vOui={true} vNon={false} valeur={q.plus_15_ans} disabled={disabled} onChange={(v) => set('plus_15_ans', v)} /></div>
      <div className="row2">
        {champ('surface_m2', '4. Surface habitable', { suffixe: 'm²', placeholder: '110' })}
        {champ('pieces_vie', '6. Pièces à vivre', { placeholder: '5' })}
      </div>
      <div className="qc-q"><b>5. Compteur électrique</b><Choix<'mono' | 'tri'> label="Compteur" options={[{ v: 'mono', l: 'Monophasé' }, { v: 'tri', l: 'Triphasé' }]} valeur={q.compteur} disabled={disabled} onChange={(v) => set('compteur', v)} /></div>
      {champ('hauteur_plafond', '7. Hauteur sous plafond', { suffixe: 'm', placeholder: '2,50', decimal: true })}
      <div className="qc-q"><b>8. Type de radiateurs</b> <span className="muted small">(plusieurs possibles)</span>
        <div className="choix-g" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))' }}>
          {RADIATEURS.map(([k, l]) => { const on = q.radiateurs.includes(k); return (
            <button key={k} type="button" role="checkbox" aria-checked={on} disabled={disabled} className={`choix-b ton-marque${on ? ' on' : ''}`}
              onClick={() => set('radiateurs', on ? q.radiateurs.filter((x) => x !== k) : [...q.radiateurs, k])}>
              {on && <span className="choix-i" aria-hidden="true">✓</span>}<span className="choix-t">{l}</span></button>) })}
        </div>
      </div>
      <label className="qc-q"><b>9. Système de chauffage actuel</b>
        <select value={q.chauffage ?? ''} disabled={disabled} onChange={(e) => set('chauffage', (e.target.value || null) as Qualif['chauffage'])}>
          <option value="">Choisir…</option>
          {CHAUFFAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      <div className="qc-q"><b>10. L’eau chaude</b>
        <Choix<'oui' | 'non'> label="Eau chaude" options={[{ v: 'oui', l: 'Produite par le chauffage' }, { v: 'non', l: 'Ballon séparé' }]} valeur={q.ecs_par_chauffage === null ? null : q.ecs_par_chauffage ? 'oui' : 'non'} disabled={disabled} onChange={(v) => set('ecs_par_chauffage', v === 'oui')} />
      </div>
      <div className="row2">
        {champ('nb_personnes', '11. Personnes au foyer', { placeholder: '3' })}
        {champ('rfr', '12. Revenu fiscal de référence', { suffixe: '€', placeholder: '28 000' })}
      </div>
      <p className="muted small">RFR : la somme de tous les avis d’impôt du foyer.</p>

      <div className={`qc-res${bl.length ? ' ko' : r.categorie ? ` cat-${r.categorie}` : ''}`} role="status" aria-live="polite">
        {bl.length > 0 && <p><b>⚠ Non éligible</b> : {bl.join(' ; ')}</p>}
        {r.categorie ? <p className="qc-fiche"><b>{CATEGORIE_LABEL[r.categorie]}</b>{zone && q.nb_personnes ? <span className="muted small"> · plafonds pour {q.nb_personnes} pers. ({zone === 'idf' ? 'Île-de-France' : 'hors Île-de-France'}) : bleue {plafond('tres_modeste', zone, q.nb_personnes).toLocaleString('fr-FR')} €, jaune {plafond('modeste', zone, q.nb_personnes).toLocaleString('fr-FR')} €, violette {plafond('intermediaire', zone, q.nb_personnes).toLocaleString('fr-FR')} €</span> : null}</p>
          : q.rfr != null && q.nb_personnes ? <p className="qc-fiche"><b>Hors Île-de-France : {CATEGORIE_LABEL[categorie(q.rfr, q.nb_personnes, 'hors_idf')]}</b><br /><b>Île-de-France : {CATEGORIE_LABEL[categorie(q.rfr, q.nb_personnes, 'idf')]}</b><span className="muted small"> · renseignez la commune pour trancher</span></p>
          : <p className="muted small">Fiche : renseignez le nombre de personnes et le RFR.</p>}
        <p className="muted small">{BAREME_VALIDITE}.</p>
      </div>
    </div>
  )
}
