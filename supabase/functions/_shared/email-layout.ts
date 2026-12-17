// Gabarit HTML commun des e-mails (compatible clients mail : tables, styles en ligne, 600 px).
// Le logo est servi par l'app (public/logo-couleur.png) : il faut donc une URL absolue publique (PORTAL_BASE_URL).
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Même identité que le site remplacement-parebrise-paris.fr : fond crème rosé, encre quasi noire, orange-rouge, coins arrondis, Manrope.
const INK = '#17171A', ACCENT = '#4E8A2A', MUTED = '#5E5955', BG = '#F7F9F5', LINE = '#ECE3DE', FONT = "Manrope,'Segoe UI',Arial,Helvetica,sans-serif"

export interface LayoutOptions {
  /** URL de base publique de l'app (logo : <base>/logo-couleur.png) */
  baseUrl: string
  /** Texte d'aperçu affiché dans la liste de la boîte mail */
  preheader?: string
  /** Titre en bandeau, sous le logo */
  title: string
  /** Contenu HTML déjà échappé */
  body: string
  /** Bouton d'action (facultatif) */
  cta?: { label: string; url: string }
  /** Petit texte sous le contenu (HTML déjà échappé) */
  note?: string
  /** Objet de l'envoi rappelé en pied de page : « demande » (prospect de la landing) ou « dossier » (défaut) */
  cadre?: 'demande' | 'dossier'
}

export function emailLayout(o: LayoutOptions): string {
  const logo = `${o.baseUrl.replace(/\/+$/, '')}/logo-couleur.png`   // PNG : le WebP n'est pas lu par tous les clients mail
  const cta = o.cta
    ? `<tr><td align="center" style="padding:8px 32px 28px"><a href="${esc(o.cta.url)}" class="c-accent" style="background:${ACCENT};color:#ffffff;text-decoration:none;padding:16px 32px;border-radius:999px;font-family:${FONT};font-weight:800;font-size:16px;display:inline-block">${esc(o.cta.label)}</a></td></tr>`
    : ''
  const note = o.note ? `<tr><td style="padding:0 32px 28px;font-size:13px;line-height:1.5;color:${MUTED}">${o.note}</td></tr>` : ''
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>${esc(o.title)}</title><style>:root{color-scheme:light only;supported-color-schemes:light only}@media (prefers-color-scheme:dark){.c-bg{background:${BG}!important}.c-white{background:#ffffff!important;color:${INK}!important}.c-accent{background:${ACCENT}!important;color:#ffffff!important}.c-ink{background:${INK}!important;color:#ffffff!important}.t-ink,.t-ink span,.t-ink b,.t-ink p,.t-ink li,.t-ink h1{color:${INK}!important}}[data-ogsc] .c-bg{background:${BG}!important}[data-ogsc] .c-white{background:#ffffff!important}[data-ogsc] .c-accent{background:${ACCENT}!important}[data-ogsc] .c-ink{background:${INK}!important}[data-ogsc] .t-ink,[data-ogsc] .t-ink *{color:${INK}!important}body,table,td,p,a,span{-webkit-text-size-adjust:100%}</style></head>
<body class="c-bg" style="margin:0;padding:0;background:${BG}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(o.preheader ?? o.title)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="c-bg" bgcolor="${BG}" style="background:${BG};padding:24px 12px"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" class="c-white" bgcolor="#ffffff" style="max-width:600px;width:100%;background:#ffffff;border:1px solid ${LINE};border-radius:20px;overflow:hidden;font-family:${FONT};color:${INK}">
<tr><td align="center" class="c-bg" bgcolor="${BG}" style="background:${BG};padding:26px 32px 18px;border-bottom:1px solid ${LINE}"><img src="${esc(logo)}" alt="Eco Habitat" width="190" style="display:block;border:0;height:auto;max-width:190px"></td></tr>
<tr><td style="padding:26px 32px 12px"><h1 class="t-ink" style="margin:0;font-family:${FONT};font-weight:800;font-size:26px;line-height:1.2;color:${INK}">${esc(o.title)}</h1></td></tr>
<tr><td class="t-ink" style="padding:0 32px 20px;font-size:15px;line-height:1.6">${o.body}</td></tr>
${cta}${note}
<tr><td align="center" class="c-ink" bgcolor="${INK}" style="background:${INK};padding:20px 32px;font-size:12px;line-height:1.6;color:#D9D2C6"><b style="color:#ffffff;font-size:13px">Eco Habitat</b><br>Cet e-mail vous est adressé dans le cadre de votre ${o.cadre ?? 'dossier'}.</td></tr>
</table></td></tr></table></body></html>`
}
