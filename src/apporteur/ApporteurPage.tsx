import { useEffect, useRef, useState } from 'react'
import { ApporteurError, apporteurInfo, creerClient, envoyerPiece, type Client, type Slot } from './api'
import { toJpeg } from '../portal/image'
import { checkPdfFile, PDF_MESSAGE } from '../portal/pdfCheck'
import AdresseInput from '../rdv/AdresseInput'

// Page publique du lien d'apporteur d'affaires (/apporteur/:token) : le technicien enregistre un nouveau client en un écran —
// prénom, nom, téléphone, e-mail, photo de l’avis d’impôt, photo de l'assurance. À l'envoi, le dossier entre directement dans le CRM,
// rattaché à lui. Pas de compte, pas de scanner : l'appareil photo du téléphone, c'est tout.
// fichier : nom de la pièce dans les boutons « Choisir… », pour qu'on sache toujours quel document on est en train de joindre
// photo : true = photo seulement (jamais de PDF) : les trois photos de l'impact, comme dans le lien client
const PIECES: { slot: Slot; label: string; shoot: string; help: string; fichier: string; photo?: true }[] = [
  { slot: 'cl_carte_grise', label: 'Avis d’impôt', shoot: 'Photographier l’avis d’impôt', help: 'À plat, bien éclairée, les 4 coins visibles.', fichier: 'l’avis d’impôt' },
  { slot: 'cl_memo_assurance', label: 'Assurance', shoot: 'Photographier la taxe foncière', help: 'Attestation ou carte verte, complète et lisible (photo ou PDF).', fichier: 'la taxe foncière' },
  { slot: 'cl_bris_2', label: 'Impact en gros plan', shoot: 'Photographier l’impact de près', help: 'À 20–30 cm de l’impact, net, sans reflet.', fichier: 'la photo de l’impact (gros plan)', photo: true },
  { slot: 'cl_bris_1', label: 'Pare-brise en entier', shoot: 'Photographier le pare-brise en plan large', help: 'Tout le pare-brise de face, à 2 m environ.', fichier: 'la photo du pare-brise entier', photo: true },
  { slot: 'cl_bris_3', label: 'Vue de l’intérieur', shoot: 'Photographier depuis l’intérieur', help: 'Depuis le siège conducteur, l’impact visible.', fichier: 'la photo depuis l’intérieur', photo: true },
]
interface Piece { blob: Blob; url: string | null; nom: string }   // url : vignette (image) ; null pour un PDF
const MAX_PDF = 8 * 1024 * 1024
const onPhone = () => { try { return /iPhone|iPad|Android|Mobile/i.test(navigator.userAgent) } catch { return true } }
const telOk = (t: string) => /^[0-9+ .()-]{6,30}$/.test(t.trim()) && /^0[1-9]\d{8}$/.test(t.replace(/\D/g, '').replace(/^0033/, '0').replace(/^33(?=\d{9}$)/, '0'))
const VIDE: Client = { prenom: '', nom: '', telephone: '', email: '', adresse: '', lat: null, lon: null, insee: null, commune: null }

export default function ApporteurPage() {
  const token = location.pathname.split('/')[2] ?? ''
  const [apporteur, setApporteur] = useState<string | null>(null)
  const [fatal, setFatal] = useState('')
  const [f, setF] = useState<Client>(VIDE)
  const [site, setSite] = useState('')   // leurre anti-robot : jamais affiché, toujours vide pour un humain
  const [pieces, setPieces] = useState<Partial<Record<Slot, Piece>>>({})
  const [pieceErr, setPieceErr] = useState<Partial<Record<Slot, string>>>({})
  const [prep, setPrep] = useState<Slot | ''>('')
  const [busy, setBusy] = useState<'' | 'create' | Slot>('')
  const [err, setErr] = useState('')
  const [dossier, setDossier] = useState<{ id: string; numero: string } | null>(null)
  const [sent, setSent] = useState<Partial<Record<Slot, boolean>>>({})
  const [done, setDone] = useState(false)
  const camRef = useRef<HTMLInputElement>(null), fileRef = useRef<HTMLInputElement>(null)
  const forSlot = useRef<Slot>('cl_carte_grise')

  useEffect(() => {
    const add = (name: string, content: string) => { const m = document.createElement('meta'); m.name = name; m.content = content; document.head.appendChild(m); return m }
    const a = add('robots', 'noindex, nofollow'), b = add('referrer', 'no-referrer'); document.title = 'Nouveau client · Eco Habitat'
    return () => { a.remove(); b.remove() }
  }, [])
  useEffect(() => {
    apporteurInfo(token).then(setApporteur).catch((e: ApporteurError) => setFatal(e.status === 404 ? 'Ce lien n’est plus valable. Demande un nouveau lien à Eco Habitat.' : e.message))
  }, [token])

  const set = (k: 'prenom' | 'nom' | 'telephone' | 'email', v: string) => setF((p) => ({ ...p, [k]: v }))
  const adresseOk = f.adresse.trim().length >= 8
  const pret = f.prenom.trim().length > 0 && f.nom.trim().length > 0 && telOk(f.telephone) && adresseOk && PIECES.every((p) => !!pieces[p.slot]) && !prep && !busy

  async function prendre(slot: Slot, file: File) {
    setPrep(slot); setPieceErr((p) => ({ ...p, [slot]: '' })); setErr('')
    try {
      let pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
      let src: Blob = file
      if (pdf && PIECES.find((p) => p.slot === slot)?.photo) throw new Error('Pour cette photo, pas de PDF : prends-la en photo.')
      if (pdf) {
        if (file.size > MAX_PDF) throw new Error('Ce PDF est trop volumineux (8 Mo maximum). Prends-le en photo.')
        const v = await checkPdfFile(file)
        if (v.kind === 'image') { pdf = false; src = new Blob([file], { type: v.mime }) }
        else if (v.kind !== 'pdf') throw new Error(PDF_MESSAGE[v.kind])
      }
      const blob = pdf ? new Blob([file], { type: 'application/pdf' }) : await toJpeg(src)
      setPieces((p) => { const old = p[slot]; if (old?.url) URL.revokeObjectURL(old.url); return { ...p, [slot]: { blob, url: pdf ? null : URL.createObjectURL(blob), nom: file.name } } })
      setSent((s) => ({ ...s, [slot]: false }))
    } catch (e) { setPieceErr((p) => ({ ...p, [slot]: (e as Error).message || 'Cette photo ne peut pas être traitée. Réessaie.' })) }
    setPrep('')
  }
  const shoot = (slot: Slot) => { forSlot.current = slot; camRef.current?.click() }
  const pick = (slot: Slot) => { forSlot.current = slot; fileRef.current?.click() }

  // Enregistrement : le dossier d'abord, puis chaque pièce. En cas d'échec, on reprend là où on en était (dossier gardé, pièces déjà envoyées non renvoyées).
  async function enregistrer() {
    setErr('')
    try {
      let d = dossier
      if (!d) { setBusy('create'); d = await creerClient(token, { ...f, prenom: f.prenom.trim(), nom: f.nom.trim(), telephone: f.telephone.trim(), email: f.email.trim().toLowerCase(), adresse: f.adresse.trim().replace(/\s+/g, ' ') }, site); setDossier(d) }
      for (const p of PIECES) {
        const piece = pieces[p.slot]
        if (!piece || sent[p.slot]) continue
        setBusy(p.slot)
        await envoyerPiece(token, d.id, p.slot, piece.blob)
        setSent((s) => ({ ...s, [p.slot]: true }))
      }
      setDone(true); window.scrollTo({ top: 0 })
    } catch (e) { setErr((e as Error).message) }
    setBusy('')
  }
  function nouveau() {
    for (const p of Object.values(pieces)) if (p?.url) URL.revokeObjectURL(p.url)
    setF(VIDE); setSite(''); setPieces({}); setPieceErr({}); setErr(''); setDossier(null); setSent({}); setDone(false)
    window.scrollTo({ top: 0 })
  }

  if (fatal) return <Shell><div className="card"><h1>Lien indisponible</h1><p className="muted">{fatal}</p></div></Shell>
  if (apporteur === null) return <Shell><p className="muted" style={{ textAlign: 'center' }}>Chargement…</p></Shell>
  if (done && dossier) return (
    <Shell>
      <div className="card step-card">
        <div className="done-head" role="status">
          <svg className="done-badge" viewBox="0 0 64 64" width="64" height="64" aria-hidden>
            <defs><linearGradient id="dg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#27AE7A" /><stop offset="1" stopColor="#127049" /></linearGradient></defs>
            <circle className="ring" cx="32" cy="32" r="29.5" fill="none" stroke="#157A53" strokeOpacity=".22" strokeWidth="1.5" />
            <circle className="disc" cx="32" cy="32" r="23" fill="url(#dg)" />
            <path className="tick" d="M22 33l7 7 13-14.5" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <h1>Client enregistré</h1>
        </div>
        {dossier.numero && <p className="done-date">Dossier {dossier.numero}</p>}
        <p className="done-text"><b>{f.prenom} {f.nom}</b> est dans le CRM, rattaché à toi ({apporteur}). Avis d’impôt, assurance et photos de l’impact sont jointes : tu reçois un e-mail de confirmation.</p>
        <p className="done-text muted small">L’équipe prend le relais : rendez-vous, assurance, intervention.</p>
        <button type="button" className="btn primary sticky" onClick={nouveau}>Nouveau client</button>
      </div>
    </Shell>
  )

  const busyLabel = busy === 'create' ? 'Enregistrement du client…' : busy ? `Envoi : ${PIECES.find((p) => p.slot === busy)?.label.toLowerCase()}…` : ''
  return (
    <Shell>
      <div className="card step-card">
        <h1>Nouveau client</h1>
        <p className="muted small" style={{ margin: 0 }}>Apporté par <b>{apporteur}</b>. Identité, adresse d’intervention, avis d’impôt, assurance et trois photos de l’impact : le dossier entre directement dans le CRM, complet, et l’équipe rappelle le client.</p>
        <div className="row2">
          <label>Prénom *<input value={f.prenom} autoComplete="off" autoCapitalize="words" maxLength={80} disabled={!!busy} onChange={(e) => set('prenom', e.target.value)} /></label>
          <label>Nom *<input value={f.nom} autoComplete="off" autoCapitalize="words" maxLength={80} disabled={!!busy} onChange={(e) => set('nom', e.target.value)} /></label>
        </div>
        <label>Téléphone *<input value={f.telephone} type="tel" inputMode="tel" autoComplete="off" placeholder="06 12 34 56 78" maxLength={30} disabled={!!busy} onChange={(e) => set('telephone', e.target.value)} />
          {f.telephone.trim().length >= 6 && !telOk(f.telephone) && <span className="error" role="alert">Numéro français à 10 chiffres attendu.</span>}</label>
        <AdresseInput label="Adresse d’intervention *" value={f.adresse} geo={f.lat != null} onChange={(a) => setF((p) => ({ ...p, adresse: a.adresse, lat: a.lat, lon: a.lon, insee: a.insee, commune: a.commune }))} />
        <span className="muted small" style={{ marginTop: -6 }}>Là où le technicien intervient (domicile, travail, parking…) : tape le début, puis choisis dans la liste.</span>
        {f.adresse.trim().length > 0 && !adresseOk && <span className="error" role="alert">Adresse complète attendue (rue, code postal, ville).</span>}
        <label>E-mail<input value={f.email} type="email" inputMode="email" autoComplete="off" placeholder="facultatif" maxLength={200} disabled={!!busy} onChange={(e) => set('email', e.target.value)} /></label>
        <input type="text" name="website" value={site} onChange={(e) => setSite(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden style={{ position: 'absolute', left: -9999, width: 1, height: 1, opacity: 0 }} />

        {PIECES.map((p) => {
          const piece = pieces[p.slot], ok = !!piece, envoyee = !!sent[p.slot]
          return (
            <section key={p.slot} className="piece">
              <h2>{p.label} *</h2>
              <div className="doc-block">
                {!ok && <p className="muted help">{p.help}</p>}
                {ok && (
                  <div className="received">
                    {piece.url ? <span className="thumb-btn" style={{ cursor: 'default' }}><img src={piece.url} alt="" /></span> : <span className="thumb-btn pdf">PDF</span>}
                    <span className={`chip ${envoyee ? 'valid' : 'blue'}`}>{envoyee ? 'Envoyée ✓' : `✓ ${p.label} prête`}</span>
                  </div>
                )}
                {pieceErr[p.slot] && <p className="error" role="alert">{pieceErr[p.slot]}</p>}
                {prep === p.slot ? <div className="sending" role="status"><i aria-hidden />Préparation…</div> : !ok ? (
                  <div className="actions">
                    <button type="button" className="btn primary" disabled={!!busy} onClick={() => shoot(p.slot)}>📷 {onPhone() ? p.shoot : `Choisir ${p.fichier}${p.photo ? '' : ' (photo ou PDF)'}`}</button>
                    <button type="button" className="link-btn" disabled={!!busy} onClick={() => pick(p.slot)}>ou choisir {p.fichier} dans {p.photo ? 'la galerie' : 'mes fichiers (photo ou PDF)'}</button>
                  </div>
                ) : !envoyee && (
                  <div className="links quiet"><button type="button" className="link-btn" disabled={!!busy} onClick={() => shoot(p.slot)}>Reprendre</button><button type="button" className="link-btn" disabled={!!busy} onClick={() => pick(p.slot)}>Choisir un autre fichier pour {p.fichier}</button></div>
                )}
              </div>
            </section>
          )
        })}

        {err && <p className="error" role="alert" style={{ textAlign: 'center' }}>{err}</p>}
        {busy ? <div className="sending" role="status"><i aria-hidden />{busyLabel}</div> : (
          <button type="button" className="btn primary sticky" disabled={!pret} onClick={() => void enregistrer()}>{dossier ? 'Réessayer l’envoi' : 'Enregistrer le client'}</button>
        )}
        {!pret && !busy && <p className="muted small" style={{ textAlign: 'center', margin: 0 }}>Il manque : {[!f.prenom.trim() && 'le prénom', !f.nom.trim() && 'le nom', !telOk(f.telephone) && 'un téléphone valide', !adresseOk && 'l’adresse d’intervention', ...PIECES.filter((p) => !pieces[p.slot]).map((p) => `la photo « ${p.label.toLowerCase()} »`)].filter(Boolean).join(', ')}.</p>}
      </div>
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const x = e.target.files?.[0]; if (x) void prendre(forSlot.current, x); e.target.value = '' }} />
      <input ref={fileRef} type="file" accept="image/*,application/pdf,.pdf" hidden onChange={(e) => { const x = e.target.files?.[0]; if (x) void prendre(forSlot.current, x); e.target.value = '' }} />
      <p className="rgpd">🔒 Informations chiffrées (connexion sécurisée SSL), transmises uniquement à Eco Habitat.</p>
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="portal apporteur">
      <img src="/logo-couleur.png" alt="Eco Habitat" className="logo" />
      {children}
    </div>
  )
}
