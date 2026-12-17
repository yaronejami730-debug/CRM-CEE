// LeadGold (28/11/2026) : leurs demandes (site, Meta, Google…) arrivent dans l'onglet « Leads » de l'app de saisie.
// Option 2 de leur doc (https://hub.leadgold.fr/docs/api) : on vient chercher, chaque minute (tick de la fonction rappels),
//   GET https://hub.leadgold.fr/api/v1/demandes?depuis=<ISO>&limite=100   Authorization: Bearer <LEADGOLD_API_KEY>
// Curseur : le cree_le le plus récent déjà reçu (gardé dans leads.demande_at des leads « lg: »), 30 s de recouvrement.
// Jamais de doublon : une demande déjà reçue (external_id = « lg:<id> ») est ignorée ; même téléphone = même lead, remis à jour.
// Notification au bureau seulement pour une demande de moins d'une heure (pas de rafale au premier branchement).
import { type DemandeLG, depuisLeadGold, estRecrutement } from './leadgold-lib.ts'
import { pousserBureau } from './alerte-saisie.ts'
import { nouveauLeadSaisie } from './notifs-saisie.ts'
import { contactTest } from '../saisie-dossier/lib.ts'

/** Une demande LeadGold → `leads` (webhook ou récupération). Déjà reçue → rien. Plus d'une heure → importée sans notification ni relance. */
export async function enregistrerDemande(env: (k: string) => string, url: string, H: Record<string, string>, d: DemandeLG): Promise<'deja' | 'refuse' | 'erreur' | 'ok'> {
  if (!d?.id || !d.cree_le) return 'refuse'
  const deja = await fetch(`${url}/rest/v1/leads?external_id=eq.${encodeURIComponent(`lg:${d.id}`)}&select=id&limit=1`, { headers: H })
  if (deja.ok && ((await deja.json()) as unknown[]).length) return 'deja'
  const lead = depuisLeadGold(d)
  if (!lead) { console.log(JSON.stringify({ leadgold: 'refuse', id: d.id })); return 'refuse' }
  // 10/12/2026 (audit, SQL 156) : chaque demande LeadGold n'est traitée qu'UNE fois. Avant, deux demandes du même téléphone (même lead)
  // s'écrasaient external_id l'une l'autre : à chaque passage (toutes les 10 s), aucune des deux n'était « déjà reçue » → nouvel
  // enregistrement + « Lead qui redemande » en boucle. Réservation atomique de l'id AVANT l'enregistrement (insert … on conflict do nothing).
  const resa = await fetch(`${url}/rest/v1/leads_lg_ids?on_conflict=id`, { method: 'POST', headers: { ...H, Prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify({ id: `lg:${d.id}`.slice(0, 100) }) })
  const reserve = resa.ok ? ((await resa.json()) as unknown[]).length > 0 : null   // null : SQL 156 pas encore appliqué (ancien contrôle seul)
  if (reserve === false) return 'deja'
  const liberer = () => reserve ? fetch(`${url}/rest/v1/leads_lg_ids?id=eq.${encodeURIComponent(`lg:${d.id}`.slice(0, 100))}`, { method: 'DELETE', headers: H }).catch(() => undefined) : Promise.resolve(undefined)
  const recent = Date.now() - new Date(d.cree_le).getTime() < 3_600_000
  // 10/12/2026 (SQL 150) : campagne recrutement → kind « recrutement » (onglet Recrutement de la saisie, jamais mélangé aux clients)
  const recrutement = estRecrutement(d)
  const ligne = Object.fromEntries(Object.entries({ kind: recrutement ? 'recrutement' : 'client', ...lead, demande_at: d.cree_le, ...(recent ? {} : { relance_n: 4 }) }).filter(([, v]) => v != null && v !== ''))
  const w = await fetch(`${url}/rest/v1/leads?on_conflict=kind,phone_norm`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify(ligne) })
  if (!w.ok) { console.log(JSON.stringify({ leadgold: 'enregistrement', status: w.status, detail: (await w.text()).slice(0, 200) })); await liberer(); return 'erreur' }
  const l = ((await w.json()) as { id: string; created_at: string; dossier_id: string | null }[])[0]
  // Contact de test du propriétaire (même règle que les doublons de dossiers) : toujours un NOUVEAU lead à appeler, pour pouvoir tester
  // la notification et les relances autant de fois qu'on veut (jamais rangé dans « Dossier créé »).
  const test = !!l && contactTest(lead.telephone ?? '', lead.email ?? '')
  if (l && test) {
    await fetch(`${url}/rest/v1/leads?id=eq.${l.id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' },
      body: JSON.stringify({ dossier_id: null, etat: 'nouveau', relance_n: 0, relance_at: null, ouvert_at: null, premier_appel_at: null, created_at: new Date().toISOString() }) }).catch(() => undefined)
    l.dossier_id = null; l.created_at = new Date().toISOString()
  }
  if (l && recrutement) {   // candidat : sa propre notification (saisie seulement), aucune relance de lead client
    if (recent) {
      const qui = [lead.contact_prenom, lead.contact_nom].filter(Boolean).join(' ') || lead.telephone || 'Un candidat'
      await pousserBureau(env, url, H, { titre: '👷 Nouveau candidat (recrutement)', corps: `${qui}${lead.ville ? ` · ${lead.ville}` : ''}`, tag: `candidat-${l.id}`,
        saisie: { titre: '👷 Nouveau candidat', corps: qui, icon: '/notif/lead.png', page: '?v=recrutement', tag: `candidat-${l.id}` } }).catch(() => 0)
    }
    return 'ok'
  }
  if (l && !l.dossier_id && recent) {
    const nouveau = Date.now() - new Date(l.created_at).getTime() < 120_000
    const qui = [lead.contact_prenom, lead.contact_nom].filter(Boolean).join(' ') || lead.telephone || lead.email || 'Nouveau contact'
    const src = lead.source.replace(/^LeadGold\s*·\s*/, '')
    await pousserBureau(env, url, H, { titre: `📣 ${nouveau ? 'Nouveau lead' : 'Lead qui redemande'} · ${src}`, corps: `${qui}${lead.dommage ? ` · ${lead.dommage}` : ''}${lead.vehicule ? ` · ${lead.vehicule}` : ''}\n📞 À appeler tout de suite`, tag: `lead-${l.id}`, crm: '/crm/leads',
      saisie: nouveau ? nouveauLeadSaisie(l.id) : null }).catch(() => 0)   // 09/12/2026 : saisie « 🟠 Nouveau lead » (9 h-21 h), CRM inchangé
  }
  return 'ok'
}

/** Filet de sécurité (option 2), chaque minute. Premier appel : TOUT l'historique LeadGold (sans notification). */
/** Voyant de santé (SQL 123) : dernier essai LeadGold, réussi ou non, et pourquoi */
async function etat(url: string, H: Record<string, string>, ok: boolean, detail: string) {
  await fetch(`${url}/rest/v1/integrations_etat?on_conflict=nom`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ nom: 'leadgold', ok, detail: detail.slice(0, 300), essai_at: new Date().toISOString(), ...(ok ? { dernier_ok_at: new Date().toISOString() } : {}) }) }).catch(() => undefined)
}

export async function recupererLeadGold(env: (k: string) => string, url: string, H: Record<string, string>): Promise<number> {
  const cle = env('LEADGOLD_API_KEY')
  if (!cle) return 0
  const c = await fetch(`${url}/rest/v1/leads?external_id=like.lg:*&select=demande_at&order=demande_at.desc.nullslast&limit=1`, { headers: H })
  const dernier = c.ok ? ((await c.json()) as { demande_at: string | null }[])[0]?.demande_at : null
  let depuis = dernier ? new Date(new Date(dernier).getTime() - 30_000).toISOString() : '2020-01-01T00:00:00Z'
  let n = 0
  for (let page = 0; page < 20; page++) {
    const r = await fetch(`https://hub.leadgold.fr/api/v1/demandes?depuis=${encodeURIComponent(depuis)}&limite=100`, { headers: { Authorization: `Bearer ${cle}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
    if (!r.ok) { const t = (await r.text().catch(() => '')).slice(0, 150); console.log(JSON.stringify({ leadgold: 'erreur', status: r.status })); await etat(url, H, false, `HTTP ${r.status} ${t}`); return n }
    const j = (await r.json()) as { demandes?: DemandeLG[]; suivant?: string | null }
    await etat(url, H, true, `${(j.demandes ?? []).length} demande(s) reçue(s) depuis ${depuis}`)
    for (const d of j.demandes ?? []) if ((await enregistrerDemande(env, url, H, d)) === 'ok') n++
    if (!j.suivant) break
    depuis = j.suivant
  }
  if (n) console.log(JSON.stringify({ leadgold: 'recus', n }))
  return n
}
