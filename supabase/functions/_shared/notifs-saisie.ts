// Notifications des téléphones de la SAISIE (09/12/2026, demande du propriétaire). Textes et règles : notifs-saisie-texte.ts.
// Ici : lecture de la base et envoi. Le CRM n'est jamais concerné (ses notifications restent dans alerte-saisie.ts, option crm).
//  • notifsSaisieChangements : appelée pour chaque dossier de la file dossier_changements (fonction rappels, immédiat) :
//      ⚪ Lien ouvert · 🔵 Document reçu · 💬 Nouveau message (sauf messages écrits par la saisie).
//  • notifsSaisieTick : tâche de chaque minute (fonction rappels) :
//      ⚫ Lead toujours pas appelé · 🟢 Rappel client (lead, 15 min avant) · 🔵 Photos manquantes (toutes les 5 min)
//      9 h : 🔴 N leads reçus cette nuit + ⚪ N clients : documents pas reçus · 18 h : 🔵 Intervention prévue demain.
//  Chaque envoi est réservé d'abord (portal_hit, clé unique) : jamais deux fois la même notification, même si deux passages se croisent.
import { pousserSaisie } from './alerte-saisie.ts'
import { memeMessage } from './notifs-saisie-texte.ts'
import {
  complet, enJournee, heureParis, instantParis, jamaisAppele, jourParis, MAX_IDS, nomClient, notifDocsPasRecus, notifDocument, notifInterventionDemain,
  notifLeadsNuit, notifLienOuvert, notifMessage, notifNouveauLead, notifPasAppele, notifPhotosManquantes, notifPretRG, notifRappel, nuitDe, pasAppeleDu,
  photosManquantes, pieceDuChangement, piecesRecues, precomplet, SLOTS_EXIGES, type NotifSaisie,
} from './notifs-saisie-texte.ts'

type Env = (k: string) => string
type Hd = Record<string, string>

/** Réserve une notification (une seule fois par clé sur `fenetre_s` secondes). Sans réponse lisible : on n'envoie pas (pas de doublon). */
async function reserver(url: string, H: Hd, cle: string, fenetre_s: number): Promise<boolean> {
  const h = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: H, body: JSON.stringify({ p_bucket: cle, p_limit: 1, p_window_s: fenetre_s }) }).catch(() => null)
  return !!h?.ok && (await h.json().catch(() => false)) === true
}
const lire = async <T,>(url: string, H: Hd, chemin: string): Promise<T[]> => {
  const r = await fetch(`${url}/rest/v1/${chemin}`, { headers: H }).catch(() => null)
  return r?.ok ? ((await r.json()) as T[]) : []
}

/** 🟠 Nouveau lead : seulement de 9 h à 21 h (la nuit : rien tout de suite, le résumé de 9 h s'en charge) */
export const nouveauLeadSaisie = (leadId: string, now = new Date()): NotifSaisie | null => (enJournee(now) ? notifNouveauLead(leadId) : null)

// ===== Événements d'un dossier (file dossier_changements) =====
export interface ChangementSaisie { id?: number; quoi: string; avant: string | null; apres: string | null; created_at?: string }
export async function notifsSaisieChangements(env: Env, url: string, H: Hd, dossierId: string, cs: ChangementSaisie[]): Promise<number> {
  const pieces = [...new Set(cs.map(pieceDuChangement).filter((x): x is string => !!x))]
  const ouvert = cs.some((c) => c.quoi === 'lien_ouvert'), messages = cs.filter((c) => c.quoi === 'message')
  if (!pieces.length && !ouvert && !messages.length) return 0
  const d = (await lire<{ client_prenom: string | null; client_nom: string | null; numero: string | null }>(url, H, `dossiers?id=eq.${dossierId}&select=client_prenom,client_nom,numero`))[0]
  const nom = nomClient(d?.client_prenom, d?.client_nom, d?.numero ? `Dossier ${d.numero}` : 'Client')
  let n = 0
  if (ouvert) n += await pousserSaisie(env, url, H, notifLienOuvert(dossierId, nom)).catch(() => 0)
  if (pieces.length) n += await pousserSaisie(env, url, H, notifDocument(dossierId, nom, pieces)).catch(() => 0)
  if (messages.length) {
    // le rôle de l'auteur n'est pas dans la file : on retrouve chaque message (même texte, même auteur) pour écarter ceux de la saisie.
    // Le texte envoyé est celui du NOUVEAU message (avant : le dernier message non écrit par la saisie, parfois un ancien).
    const derniers = await lire<{ id: number; author_role: string | null; author_nom: string | null; body: string }>(url, H, `dossier_messages?dossier_id=eq.${dossierId}&select=id,author_role,author_nom,body&order=created_at.desc&limit=30`)
    const pris = new Set<number>()
    for (const c of messages) {
      const m = derniers.find((x) => !pris.has(x.id) && memeMessage(x.body, c.apres) && (x.author_nom || 'Équipe').slice(0, 200) === (c.avant ?? 'Équipe'))
      if (m) pris.add(m.id)
      if (m?.author_role === 'saisie' || m?.author_role === 'appel') continue
      n += await pousserSaisie(env, url, H, notifMessage({ dossierId, client: nom, auteur: c.avant, deClient: m?.author_role === 'client', texte: m?.body ?? c.apres ?? '', id: m?.id ?? c.id })).catch(() => 0)
    }
  }
  return n
}

// ===== 🟢 Rappel d'un dossier (table rappels) : 15 min avant, appelé par rappelsDus (rappel.ts) =====
export async function notifRappelDossier(env: Env, url: string, H: Hd, o: { rappelId: string; dossierId: string; quand: Date }, now = new Date()): Promise<number> {
  const d = (await lire<{ client_prenom: string | null; client_nom: string | null; numero: string | null }>(url, H, `dossiers?id=eq.${o.dossierId}&select=client_prenom,client_nom,numero`))[0]
  const nom = nomClient(d?.client_prenom, d?.client_nom, d?.numero ? `Dossier ${d.numero}` : 'Client')
  return await pousserSaisie(env, url, H, notifRappel({ nom, quand: o.quand, now, dossierId: o.dossierId, cle: o.rappelId })).catch(() => 0)
}

// ===== Pièces des dossiers en attente du client =====
const STATUTS_AVANT_POSE = ['Nouveau', 'Infos client reçues', 'Garantie vérifiée', 'Accord assureur', 'Planifié']
interface EtatDossier { id: string; nom: string; recues: Set<string>; dernierEnvoi: number }
/** Dossiers dont le lien a été envoyé au client (30 derniers jours), pas encore posés, avec les pièces reçues et l'heure du dernier envoi du client */
export async function dossiersEnAttente(url: string, H: Hd, now: Date): Promise<EtatDossier[]> {
  const tokens = await lire<{ dossier_id: string }>(url, H, `client_tokens?kind=eq.portail&sent_at=gt.${encodeURIComponent(new Date(now.getTime() - 30 * 86400_000).toISOString())}&select=dossier_id&limit=1000`)
  const ids = [...new Set(tokens.map((t) => t.dossier_id))].slice(0, 300)
  if (!ids.length) return []
  const liste = ids.join(',')
  const statuts = encodeURIComponent(STATUTS_AVANT_POSE.map((s) => `"${s}"`).join(','))
  const [ds, ph, docs] = await Promise.all([
    lire<{ id: string; client_prenom: string | null; client_nom: string | null; numero: string | null }>(url, H, `dossiers?id=in.(${liste})&purged_at=is.null&statut=in.(${statuts})&select=id,client_prenom,client_nom,numero&order=created_at.desc`),
    lire<{ dossier_id: string; step_key: string; server_time: string | null }>(url, H, `photos?dossier_id=in.(${liste})&origine=eq.client&step_key=in.(${SLOTS_EXIGES.join(',')})&select=dossier_id,step_key,server_time&limit=5000`),
    lire<{ dossier_id: string; kind: string; created_at: string | null }>(url, H, `dossier_documents?dossier_id=in.(${liste})&kind=in.(carte_grise_client,attestation_client,identite_client,carte_grise,attestation)&select=dossier_id,kind,created_at&limit=5000`),
  ])
  return ds.map((d) => {
    const p = ph.filter((x) => x.dossier_id === d.id), k = docs.filter((x) => x.dossier_id === d.id && x.kind.endsWith('_client'))
    const temps = [...p.map((x) => x.server_time), ...k.map((x) => x.created_at)].map((t) => (t ? Date.parse(t) : 0))
    return { id: d.id, nom: nomClient(d.client_prenom, d.client_nom, d.numero ? `Dossier ${d.numero}` : 'Client'), recues: piecesRecues(p, docs.filter((x) => x.dossier_id === d.id)), dernierEnvoi: Math.max(0, ...temps) }
  })
}

// ===== Tâche de chaque minute =====
export async function notifsSaisieTick(env: Env, url: string, H: Hd, now = new Date()): Promise<number> {
  let n = 0
  const iso = (d: Date) => encodeURIComponent(d.toISOString())
  const etape = async (nom: string, f: () => Promise<number>) => { try { n += await f() } catch { console.log(JSON.stringify({ erreur: 'notifs-saisie', etape: nom })) } }

  // ⚫ Lead toujours pas appelé : UNE notification par lead, 15 min après l'arrivée (lead de la nuit : à 9 h 15), de 9 h à 21 h
  await etape('pas-appele', async () => {
    if (!enJournee(now)) return 0
    const leads = await lire<{ id: string; created_at: string; call_count: number | null; last_call_at: string | null; etat: string | null }>(url, H,
      `leads?kind=eq.client&dossier_id=is.null&do_not_contact=eq.false&etat=eq.nouveau&source=neq.${encodeURIComponent('Saisie manuelle')}&created_at=gt.${iso(new Date(now.getTime() - 24 * 3600_000))}&created_at=lt.${iso(new Date(now.getTime() - 15 * 60_000))}&select=id,created_at,call_count,last_call_at,etat&limit=100`)
    let k = 0
    for (const l of leads) {
      const min = jamaisAppele(l) ? pasAppeleDu(new Date(l.created_at), now) : null
      if (min == null || !(await reserver(url, H, `saisie-pas-appele:${l.id}:${l.created_at}`, 3 * 86400))) continue
      k += await pousserSaisie(env, url, H, notifPasAppele(l.id, min))
    }
    return k
  })

  // 🟢 Rappel client d'un lead « À rappeler » : 15 min avant l'heure choisie (une fois par heure de rappel)
  await etape('rappel-lead', async () => {
    const leads = await lire<{ id: string; contact_prenom: string | null; contact_nom: string | null; telephone: string | null; next_callback_at: string; dossier_id: string | null }>(url, H,
      `leads?kind=eq.client&etat=eq.rappeler&do_not_contact=eq.false&next_callback_at=gt.${iso(new Date(now.getTime() - 5 * 60_000))}&next_callback_at=lte.${iso(new Date(now.getTime() + 15 * 60_000))}&select=id,contact_prenom,contact_nom,telephone,next_callback_at,dossier_id&limit=50`)
    let k = 0
    for (const l of leads) {
      if (!(await reserver(url, H, `saisie-rappel-lead:${l.id}:${l.next_callback_at}`, 7 * 86400))) continue
      k += await pousserSaisie(env, url, H, notifRappel({ nom: nomClient(l.contact_prenom, l.contact_nom, l.telephone || 'Lead'), quand: new Date(l.next_callback_at), now, dossierId: l.dossier_id, leadId: l.id, cle: `${l.id}-${l.next_callback_at}` }))
    }
    return k
  })

  // 9 h : leads de la nuit + clients qui n'ont pas tout envoyé (une fois par jour)
  if (heureParis(now) === 9 && await reserver(url, H, `saisie-9h:${jourParis(now)}`, 2 * 86400)) {
    await etape('leads-nuit', async () => {
      const { debut, fin } = nuitDe(now)
      const leads = await lire<{ id: string }>(url, H, `leads?kind=eq.client&source=neq.${encodeURIComponent('Saisie manuelle')}&created_at=gte.${iso(debut)}&created_at=lt.${iso(fin)}&select=id&order=created_at.desc&limit=500`)
      return leads.length ? await pousserSaisie(env, url, H, notifLeadsNuit(leads.map((l) => l.id))) : 0
    })
    await etape('docs-pas-recus', async () => {
      const manque = (await dossiersEnAttente(url, H, now)).filter((d) => !complet(d.recues))
      return manque.length ? await pousserSaisie(env, url, H, notifDocsPasRecus(manque.map((d) => d.id))) : 0
    })
  }

  // 🔵 Photos manquantes : dossier pré-complet (avis d’impôt + attestation), une photo manque encore 2 h après le dernier envoi du client.
  // Une seule fois par dossier. De 9 h à 21 h (2 h tombées la nuit : à 9 h). Vérifié toutes les 5 minutes.
  if (enJournee(now) && await reserver(url, H, 'saisie-photos-tick', 290)) {
    await etape('photos-manquantes', async () => {
      let k = 0
      for (const d of await dossiersEnAttente(url, H, now)) {
        const age = now.getTime() - d.dernierEnvoi
        if (!d.dernierEnvoi || age < 2 * 3600_000 || age > 26 * 3600_000 || !precomplet(d.recues)) continue
        const manquent = photosManquantes(d.recues)
        if (!manquent.length || !(await reserver(url, H, `saisie-photos-manquantes:${d.id}`, 30 * 86400))) continue
        k += await pousserSaisie(env, url, H, notifPhotosManquantes(d.id, d.nom, manquent))
      }
      return k
    })
  }

  // 12/12/2026 : 📨 Prêt pour Réseau Glace : avis d’impôt + attestation reçues (puis complet), dossier pas encore envoyé (étape avant « Chez Réseau Glace »).
  // Une notification par palier et par dossier, de 9 h à 21 h ; vérifié chaque minute.
  if (enJournee(now) && await reserver(url, H, 'saisie-rg-tick', 50)) {
    await etape('pret-rg', async () => {
      const ds = (await dossiersEnAttente(url, H, now)).filter((d) => precomplet(d.recues))
      if (!ds.length) return 0
      const et = await lire<{ id: string; etape_bureau: string | null }>(url, H, `dossiers?id=in.(${ds.map((d) => d.id).join(',')})&select=id,etape_bureau`)
      const avant = new Set(et.filter((x) => ['nouveau', 'attente_documents', 'attente_verif_rg'].includes(x.etape_bureau ?? 'nouveau')).map((x) => x.id))
      let k = 0
      for (const d of ds) {
        if (!avant.has(d.id)) continue
        const c = complet(d.recues)
        if (c) { if (!(await reserver(url, H, `saisie-rg-complet:${d.id}`, 60 * 86400))) continue; await reserver(url, H, `saisie-rg-pret:${d.id}`, 60 * 86400) }
        else if (!(await reserver(url, H, `saisie-rg-pret:${d.id}`, 60 * 86400))) continue
        k += await pousserSaisie(env, url, H, notifPretRG(d.id, d.nom, c))
      }
      return k
    })
  }

  // 18 h : 🔵 Intervention prévue demain (une par intervention ; pose suspendue ou dossier annulé : rien)
  if (heureParis(now) === 18 && await reserver(url, H, `saisie-18h:${jourParis(now)}`, 2 * 86400)) {
    await etape('intervention-demain', async () => {
      const demain = jourParis(new Date(instantParis(jourParis(now), 12).getTime() + 24 * 3600_000))
      const ds = await lire<{ id: string; client_prenom: string | null; client_nom: string | null; numero: string | null; date_intervention: string; heure_intervention: string | null }>(url, H,
        `dossiers?date_intervention=eq.${demain}&purged_at=is.null&pose_suspendue_at=is.null&statut=not.in.(${encodeURIComponent('"Annulé","Clos"')})&select=id,client_prenom,client_nom,numero,date_intervention,heure_intervention&limit=${MAX_IDS}`)
      let k = 0
      for (const d of ds) k += await pousserSaisie(env, url, H, notifInterventionDemain(d.id, nomClient(d.client_prenom, d.client_nom, d.numero ? `Dossier ${d.numero}` : 'Client'), d.date_intervention, d.heure_intervention))
      return k
    })
  }
  // TODO (09/12/2026) : 🟣 notification violette (démarche du client auprès de son assureur, sans confirmation de Réseau Glace) : à venir
  return n
}
