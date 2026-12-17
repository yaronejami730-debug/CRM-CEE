import Documents from './Documents'
import ContactActions from './ContactActions'
import { LienTech } from './tech/TechCrm'
import { TYPE_CLASS, displayName, mailHref, telHref, webHref, type Contact } from './types'


export default function ContactDetail({ c, onClose, onEdit, onDelete }: {
  c: Contact; onClose: () => void; onEdit: () => void; onDelete: () => void
}) {
  const Row = ({ k, v }: { k: string; v?: React.ReactNode }) => v ? <div className="kv"><span>{k}</span><div>{v}</div></div> : null
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={onClose} aria-label="Fermer">✕</button>
        <h2>{displayName(c)}</h2>
        <div className="badges">
          <span className={`badge ${TYPE_CLASS[c.type]}`}>{c.type}</span>
        </div>
        <ContactActions c={c} />
        {(c.type === 'Technicien' || c.type === 'Partenaire technicien' || c.type === 'Calibreur') && <LienTech contactId={c.id} />}
        <Row k="Entreprise" v={c.entreprise} />
        <Row k="Téléphone" v={c.telephone && <a href={telHref(c.telephone)}>{c.telephone}</a>} />
        {c.whatsapp && c.whatsapp !== c.telephone && <Row k="WhatsApp" v={c.whatsapp} />}
        <Row k="Email" v={c.email && (mailHref(c.email) ? <a href={mailHref(c.email)}>{c.email}</a> : c.email)} />
        <Row k="Site web" v={c.site_web && <a href={webHref(c.site_web)} target="_blank" rel="noreferrer">{c.site_web}</a>} />
        <Row k="Ville / zone" v={c.ville} />
        <Row k="Notes" v={c.notes && <p className="notes">{c.notes}</p>} />
        <Documents contactId={c.id} />
        <div className="actions">
          <button className="btn danger" onClick={onDelete}>Supprimer</button>
          <button className="btn primary" onClick={onEdit}>Modifier</button>
        </div>
      </div>
    </div>
  )
}
