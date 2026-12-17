import { PhoneIcon, ChatIcon, MailIcon } from './Icons'
import { mailHref, telHref, waHref, type Contact } from './types'

export default function ContactActions({ c }: { c: Contact }) {
  const wa = c.whatsapp || c.telephone
  return (
    <div className="quick" onClick={(e) => e.stopPropagation()}>
      {c.telephone && <a className="btn call" href={telHref(c.telephone)}><PhoneIcon /> Appeler</a>}
      {wa && <a className="btn wa" href={waHref(wa)} target="_blank" rel="noreferrer"><ChatIcon /> WhatsApp</a>}
      {c.email && mailHref(c.email) && <a className="btn mail" href={mailHref(c.email)}><MailIcon /> Email</a>}
    </div>
  )
}
