import { useEffect, useRef, useState } from 'react'
import './fiche.css'

// APERÇU (serveur de développement) : ce que verra le calibreur qui ouvre son lien. Fausses données, aucun appel réseau.
// Le vrai parcours : lien du mail → « Recevoir mon code » → SMS à 4 chiffres vers le numéro enregistré du calibreur → fiche.
const CODE_EXEMPLE = '4821'

const CONTROLES: { q: string; r: 'ok' | 'ko' | 'na'; note?: string }[] = [
  { q: 'Caméra ADAS', r: 'ok' }, { q: 'Capteur de pluie et de luminosité', r: 'ok' }, { q: 'Essuie-glaces', r: 'ok' },
  { q: 'Affichage tête haute', r: 'na' }, { q: 'Carrosserie autour du pare-brise', r: 'ko', note: 'Rayure préexistante côté gauche' },
  { q: 'Contrôle ultrason', r: 'ok' }, { q: 'Test d’étanchéité', r: 'ok' },
]
const LABEL = { ok: 'Fonctionne', ko: 'Défaillant', na: 'Absent' }
const PHOTOS = ['Véhicule face', 'Véhicule arrière', 'Pare-brise posé', 'Caméra', 'Tableau de bord', 'Rayure gauche']

export default function FichePublique() {
  const [etape, setEtape] = useState<'lien' | 'code' | 'fiche'>('lien')
  const [chiffres, setChiffres] = useState(['', '', '', ''])
  const [err, setErr] = useState('')
  const [envoye, setEnvoye] = useState(false)
  const refs = useRef<(HTMLInputElement | null)[]>([])
  useEffect(() => { document.title = 'Fiche d’intervention · Eco Habitat' }, [])

  function saisir(i: number, v: string) {
    const c = v.replace(/\D/g, '').slice(-1)
    const n = [...chiffres]; n[i] = c; setChiffres(n); setErr('')
    if (c && i < 3) refs.current[i + 1]?.focus()
    if (n.every(Boolean)) {
      if (n.join('') === CODE_EXEMPLE) setEtape('fiche')
      else { setErr('Code incorrect. Réessayez.'); setChiffres(['', '', '', '']); refs.current[0]?.focus() }
    }
  }

  return (
    <div className="fc"><div className="fc-wrap">
      <div className="fc-demo"><b>APERÇU</b> : fausses données. Rien n’est envoyé.</div>
      <img className="fc-logo" src="/logo-couleur.png" alt="Eco Habitat" />

      {etape !== 'fiche' && (
        <section><div className="fc-gate">
          <h1>Fiche d’intervention</h1>
          {etape === 'lien' ? (<>
            <p>Pour protéger les informations du client, la fiche s’ouvre avec un code envoyé par SMS au numéro enregistré pour vous.</p>
            <button className="fc-btn" style={{ width: '100%', margin: 0 }} onClick={() => { setEtape('code'); setTimeout(() => refs.current[0]?.focus(), 50) }}>Recevoir mon code par SMS</button>
          </>) : (<>
            <p>Code envoyé au <b>06 •• •• 12 34</b>. Saisissez les 4 chiffres.</p>
            <div className="fc-code">
              {chiffres.map((c, i) => (
                <input key={i} ref={(el) => { refs.current[i] = el }} value={c} inputMode="numeric" autoComplete="one-time-code" maxLength={1}
                  aria-label={`Chiffre ${i + 1}`} onChange={(e) => saisir(i, e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Backspace' && !c && i > 0) refs.current[i - 1]?.focus() }} />))}
            </div>
            {err && <p className="fc-err" role="alert">{err}</p>}
            <div className="fc-hint">Aperçu : le code d’exemple est <b>{CODE_EXEMPLE}</b>.</div>
            <button className="fc-link" onClick={() => setErr('')}>Renvoyer le code</button>
          </>)}
        </div></section>
      )}

      {etape === 'fiche' && (<>
        <h1>Fiche d’intervention · calibrage ADAS</h1>
        <div className="fc-auth"><span className="fc-pill ok">✓ Accès vérifié par SMS</span><span>Code envoyé au 06 •• •• 12 34</span></div>
        <div className="fc-expire"><b>Disponible jusqu’au mer. 28 oct., 18 h</b><span>Fiche supprimée ensuite</span></div>

        <section><h2>Intervention</h2><dl>
          <div className="fc-row"><dt>N° de fiche</dt><dd>EX-2026-0042</dd></div>
          <div className="fc-row"><dt>Date</dt><dd>Lundi 26 octobre 2026, 18 h</dd></div>
          <div className="fc-row"><dt>À faire</dt><dd>Calibrage de la caméra ADAS (pare-brise remplacé)</dd></div>
          <div className="fc-row"><dt>Technicien</dt><dd>Karim T.</dd></div>
        </dl></section>

        <section><h2>Lieu et contact</h2><dl>
          <div className="fc-row"><dt>Client</dt><dd>Jean Exemple</dd></div>
          <div className="fc-row"><dt>Téléphone</dt><dd><a className="fc-tel" href="tel:+33600000000">06 00 00 00 00</a></dd></div>
          <div className="fc-row"><dt>Adresse</dt><dd>12 rue de l’Exemple<br />75000 Paris</dd></div>
        </dl></section>

        <section><h2>Véhicule</h2><dl>
          <div className="fc-row"><dt>Plaque</dt><dd className="fc-big">AB-123-CD</dd></div>
          <div className="fc-row"><dt>VIN</dt><dd>VF1EXEMPLE0000000</dd></div>
          <div className="fc-row"><dt>Modèle</dt><dd>Renault Clio V · 2021 · Intens</dd></div>
          <div className="fc-row"><dt>Pare-brise posé</dt><dd>Réf. EX-8474-ACX</dd></div>
          <div className="fc-row"><dt>Équipements</dt><dd>Caméra ADAS : oui<br />Capteur de pluie : oui<br />Chauffant : non · HUD : non</dd></div>
        </dl></section>

        <section><h2>Contrôles du technicien</h2>
          {CONTROLES.map((c) => (
            <div className="fc-ctl" key={c.q}><div>{c.q}{c.note && <small>{c.note}</small>}</div><span className={`fc-pill ${c.r}`}>{LABEL[c.r]}</span></div>))}
        </section>

        <section><h2>Photos du technicien</h2>
          <div className="fc-photos">{PHOTOS.map((p, i) => <div key={p} className={`fc-ph ${i === 5 ? 'ko' : ''}`}>{p}</div>)}</div>
        </section>

        <section><h2>Votre rapport de calibrage</h2>
          {envoye ? <div className="fc-done">Rapport reçu. Merci.</div> : (
            <form onSubmit={(e) => { e.preventDefault(); setEnvoye(true) }}>
              <div className="fc-drop"><label htmlFor="rapport">Photo ou PDF du rapport</label><input id="rapport" type="file" accept="application/pdf,image/*" required /></div>
              <button className="fc-btn" type="submit">Envoyer le rapport</button>
            </form>)}
        </section>

        <div className="fc-foot">Cette fiche est visible jusqu’au mercredi 28 octobre à 18 h, puis supprimée avec le lien.</div>
      </>)}
    </div></div>
  )
}
