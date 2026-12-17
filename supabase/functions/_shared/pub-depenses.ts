// Dépenses publicitaires (28/11/2026, SQL 121) : chaque heure (tick de la fonction rappels), dépense par jour et par campagne
// des 3 derniers jours (90 jours la première fois) → table pub_depenses. Lecture seule chez Meta et Google : on ne modifie aucune pub.
//
// Meta (Marketing API, lecture « ads_read ») : secrets META_ADS_TOKEN (jeton d'utilisateur système) + META_AD_ACCOUNT (n° du compte pub, sans « act_ »).
// Google Ads (API Google Ads, lecture) : GOOGLE_ADS_DEVELOPER_TOKEN, GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET, GOOGLE_ADS_REFRESH_TOKEN,
//   GOOGLE_ADS_CUSTOMER_ID (n° du compte, chiffres seuls) et, si le compte est géré par un compte administrateur, GOOGLE_ADS_LOGIN_CUSTOMER_ID.
// Versions d'API réglables sans redéployer : META_GRAPH_VERSION (défaut v21.0), GOOGLE_ADS_API_VERSION (défaut v21).
// Sans secrets : rien ne se passe.

type Ligne = { jour: string; plateforme: 'meta' | 'google'; campagne_id: string; campagne: string | null; depense: number; impressions: number; clics: number; conversions: number }
const jourParis = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d)

/** Lignes Meta « insights » (level=campaign, time_increment=1) → pub_depenses (logique pure, testée) */
export function lignesMeta(data: Record<string, unknown>[]): Ligne[] {
  return data.filter((x) => x && x.date_start && x.campaign_id).map((x) => {
    const actions = Array.isArray(x.actions) ? x.actions as { action_type?: string; value?: string }[] : []
    const leads = actions.filter((a) => a.action_type === 'lead' || a.action_type === 'onsite_conversion.lead_grouped').reduce((s, a) => Math.max(s, Number(a.value) || 0), 0)
    return { jour: String(x.date_start), plateforme: 'meta', campagne_id: String(x.campaign_id), campagne: x.campaign_name ? String(x.campaign_name).slice(0, 300) : null,
      depense: Number(x.spend) || 0, impressions: Number(x.impressions) || 0, clics: Number(x.clicks) || 0, conversions: leads }
  })
}

/** Résultats Google Ads searchStream → pub_depenses (coût en micros) */
export function lignesGoogle(lots: { results?: Record<string, Record<string, unknown>>[] }[]): Ligne[] {
  const out: Ligne[] = []
  for (const lot of lots) for (const r of lot.results ?? []) {
    if (!r.segments?.date || !r.campaign?.id) continue
    out.push({ jour: String(r.segments.date), plateforme: 'google', campagne_id: String(r.campaign.id), campagne: r.campaign.name ? String(r.campaign.name).slice(0, 300) : null,
      depense: Math.round(Number(r.metrics?.costMicros ?? 0) / 10_000) / 100, impressions: Number(r.metrics?.impressions ?? 0), clics: Number(r.metrics?.clicks ?? 0), conversions: Number(r.metrics?.conversions ?? 0) })
  }
  return out
}

async function meta(env: (k: string) => string, du: string, au: string): Promise<Ligne[] | null> {
  const tok = env('META_ADS_TOKEN'), compte = env('META_AD_ACCOUNT').replace(/^act_/, '')
  if (!tok || !compte) return null
  const v = env('META_GRAPH_VERSION') || 'v21.0'
  let next: string | null = `https://graph.facebook.com/${v}/act_${encodeURIComponent(compte)}/insights?level=campaign&time_increment=1&limit=500`
    + `&fields=campaign_id,campaign_name,spend,impressions,clicks,actions&time_range=${encodeURIComponent(JSON.stringify({ since: du, until: au }))}`
  const tout: Record<string, unknown>[] = []
  for (let i = 0; next && i < 20; i++) {
    const r: Response = await fetch(next, { headers: { Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(20_000) })
    const j = (await r.json().catch(() => ({}))) as { data?: Record<string, unknown>[]; paging?: { next?: string }; error?: { message?: string; code?: number } }
    if (!r.ok) { console.log(JSON.stringify({ pub: 'meta_erreur', status: r.status, code: j.error?.code, msg: j.error?.message?.slice(0, 160) })); return null }
    tout.push(...(j.data ?? [])); next = j.paging?.next ?? null
  }
  return lignesMeta(tout)
}

async function google(env: (k: string) => string, du: string, au: string): Promise<Ligne[] | null> {
  const dev = env('GOOGLE_ADS_DEVELOPER_TOKEN'), cid = env('GOOGLE_ADS_CLIENT_ID'), cs = env('GOOGLE_ADS_CLIENT_SECRET'), rt = env('GOOGLE_ADS_REFRESH_TOKEN')
  const client = env('GOOGLE_ADS_CUSTOMER_ID').replace(/\D/g, ''), login = env('GOOGLE_ADS_LOGIN_CUSTOMER_ID').replace(/\D/g, '')
  if (!dev || !cid || !cs || !rt || !client) return null
  const t = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cid, client_secret: cs, refresh_token: rt, grant_type: 'refresh_token' }), signal: AbortSignal.timeout(15_000) })
  const tj = (await t.json().catch(() => ({}))) as { access_token?: string; error?: string }
  if (!tj.access_token) { console.log(JSON.stringify({ pub: 'google_jeton', erreur: tj.error ?? t.status })); return null }
  const v = env('GOOGLE_ADS_API_VERSION') || 'v21'
  const q = `SELECT segments.date, campaign.id, campaign.name, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions FROM campaign WHERE segments.date BETWEEN '${du}' AND '${au}'`
  const r = await fetch(`https://googleads.googleapis.com/${v}/customers/${client}/googleAds:searchStream`, { method: 'POST',
    headers: { Authorization: `Bearer ${tj.access_token}`, 'developer-token': dev, 'Content-Type': 'application/json', ...(login ? { 'login-customer-id': login } : {}) },
    body: JSON.stringify({ query: q }), signal: AbortSignal.timeout(30_000) })
  const j = await r.json().catch(() => null)
  if (!r.ok) { console.log(JSON.stringify({ pub: 'google_erreur', status: r.status, detail: JSON.stringify(j).slice(0, 200) })); return null }
  return lignesGoogle(Array.isArray(j) ? j : [j])
}

export async function majDepenses(env: (k: string) => string, url: string, H: Record<string, string>): Promise<number> {
  const aMeta = !!(env('META_ADS_TOKEN') && env('META_AD_ACCOUNT')), aGoogle = !!(env('GOOGLE_ADS_DEVELOPER_TOKEN') && env('GOOGLE_ADS_REFRESH_TOKEN'))
  if (!aMeta && !aGoogle) return 0
  // une fois par heure au plus
  const h = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: H, body: JSON.stringify({ p_bucket: 'pub-depenses-1h', p_limit: 1, p_window_s: 3540 }) })
  if (!h.ok || (await h.json()) !== true) return 0
  const vide = await fetch(`${url}/rest/v1/pub_depenses?select=jour&limit=1`, { headers: H }).then((r) => r.ok ? r.json() as Promise<unknown[]> : [1]).catch(() => [1])
  const au = jourParis(new Date()), du = jourParis(new Date(Date.now() - (vide.length ? 3 : 90) * 86_400_000))
  const lots = await Promise.all([aMeta ? meta(env, du, au).catch(() => null) : null, aGoogle ? google(env, du, au).catch(() => null) : null])
  const lignes = lots.flatMap((l) => l ?? []).map((l) => ({ ...l, maj_at: new Date().toISOString() }))
  if (!lignes.length) return 0
  const w = await fetch(`${url}/rest/v1/pub_depenses?on_conflict=jour,plateforme,campagne_id`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(lignes) })
  if (!w.ok) { console.log(JSON.stringify({ pub: 'enregistrement', status: w.status, detail: (await w.text()).slice(0, 200) })); return 0 }
  console.log(JSON.stringify({ pub: 'depenses', lignes: lignes.length, du, au }))
  return lignes.length
}
