// Lecture d'un e-mail ENTIER dans la boîte contact@ (Hostinger Mail), 01/12/2026.
// Le webhook Hostinger tronque les gros e-mails (nouveau modèle Réseau Glace) : on relit alors le message par son numéro (uid)
// via le serveur MCP de Hostinger Mail (JSON-RPC sur HTTP). Lecture seule : rien n'est modifié dans la boîte.
// Secrets : HOSTINGER_MAIL_TOKEN (jeton d'accès de la boîte, créé par le propriétaire), HOSTINGER_MAILBOX_ID (facultatif).
const MCP = 'https://mcp.mail.hostinger.com/mcp'
export const BOITE_DEFAUT = 'AC4873b778f8cfd5c3a4b9b845f09b'   // contact@expressparebrise.io (identifiant de boîte, pas un secret)

/** Cherche récursivement des champs dans la réponse (forme exacte de l'outil inconnue d'avance) */
function trouve(o: unknown, k: string, prof = 0): unknown {
  if (!o || typeof o !== 'object' || prof > 6) return undefined
  if (k in (o as Record<string, unknown>)) return (o as Record<string, unknown>)[k]
  for (const v of Object.values(o as Record<string, unknown>)) { const r = trouve(v, k, prof + 1); if (r !== undefined) return r }
  return undefined
}
/** Le résultat d'un outil MCP : texte JSON dans content[0].text */
export function lireResultat(j: unknown): unknown {
  const c = trouve(j, 'content')
  const t = Array.isArray(c) ? (c.find((x) => x && typeof x === 'object' && (x as { type?: string }).type === 'text') as { text?: string } | undefined)?.text : undefined
  if (typeof t !== 'string') return trouve(j, 'structuredContent') ?? null
  try { return JSON.parse(t) } catch { return t }
}

export class BoiteMail {
  private sid: string | undefined
  constructor(private token: string, readonly boite = BOITE_DEFAUT) {}
  private async rpc(body: Record<string, unknown>): Promise<unknown> {
    const r = await fetch(MCP, { method: 'POST', headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(this.sid ? { 'Mcp-Session-Id': this.sid } : {}) }, body: JSON.stringify(body) })
    this.sid = r.headers.get('mcp-session-id') ?? this.sid
    const t = await r.text()
    if (!r.ok) throw new Error(`hostinger-mail ${r.status}`)
    if (!('id' in body)) return null
    const brut = t.trim().startsWith('{') ? t : t.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean).pop() ?? 'null'
    return JSON.parse(brut)
  }
  private n = 0
  private async ouvrir() {
    if (this.sid !== undefined) return
    await this.rpc({ jsonrpc: '2.0', id: ++this.n, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'crm-express-pare-brise', version: '1' } } })
    this.sid = this.sid ?? ''
    await this.rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }).catch(() => undefined)
  }
  async outil(nom: string, args: Record<string, unknown>): Promise<unknown> {
    await this.ouvrir()
    return lireResultat(await this.rpc({ jsonrpc: '2.0', id: ++this.n, method: 'tools/call', params: { name: nom, arguments: { mailboxResourceId: this.boite, ...args } } }))
  }
  /** Texte et HTML complets d'un e-mail */
  async texte(uid: number, dossier = 'INBOX'): Promise<{ text: string; html: string } | null> {
    const r = await this.outil('messages_text', { folder: dossier, uid })
    const text = trouve(r, 'text'), html = trouve(r, 'html')
    return typeof text === 'string' || typeof html === 'string' ? { text: typeof text === 'string' ? text : '', html: typeof html === 'string' ? html : '' } : null
  }
  /** E-mails de Réseau Glace reçus depuis une date (uid, messageId, sujet, date) */
  async mailsRG(depuis: string): Promise<{ uid: number; messageId: string; subject: string; date: string }[]> {
    const out: { uid: number; messageId: string; subject: string; date: string }[] = []
    for (let page = 1; page <= 5; page++) {
      const r = await this.outil('messages_search', { folder: 'INBOX', from: 'reseauglass.fr', since: depuis, perPage: 100, page, sort: 'uid' })
      const l = trouve(r, 'data')
      if (!Array.isArray(l) || !l.length) break
      for (const m of l as Record<string, unknown>[]) if (typeof m.uid === 'number') out.push({ uid: m.uid, messageId: String(m.messageId ?? ''), subject: String(m.subject ?? ''), date: String(m.date ?? '') })
      if (l.length < 100) break
    }
    return out
  }
}
