// 15/12/2026 (demande du propriétaire, dossier Lamihi : 1re carte grise = un AUTRE véhicule, la bonne envoyée ensuite était ignorée) :
// la plaque doit figurer sur la carte grise (champ A) ET sur l'attestation d'assurance. Chaque lecture IA est gardée sur la pièce
// (dossier_documents.lecture_ia = { piece, plaque, … }), puis on décide :
//  - attestation lue avec une plaque : elle ARBITRE. La carte grise qui porte cette plaque (la plus récente) donne le véhicule ;
//    aucune carte grise ne la porte → alerte « carte grise et assurance ne correspondent pas » (rien n'est changé).
//  - pas d'attestation lue : la DERNIÈRE carte grise fait foi.
// Si le véhicule retenu a une autre plaque que le dossier, plaque / VIN / marque / modèle / année / adresse sont remplacés (journal + alerte).
// Logique pure (plaqueSiv, decision) testée par vitest ; appliquer() ne lève jamais d'erreur.

export type Piece = 'carte_grise' | 'attestation'
export interface Lecture { piece: Piece; plaque: string | null; vin?: string | null; marque?: string | null; modele?: string | null; annee?: number | null; adresse_carte_grise?: string | null; le: string }

/** Plaque normalisée « AB-123-CD » (format SIV), ou null */
export function plaqueSiv(v: unknown): string | null {
  const s = String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  const m = /^([A-Z]{2})(\d{3})([A-Z]{2})$/.exec(s)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}
const txt = (v: unknown, n: number) => { const s = typeof v === 'string' ? v.trim() : ''; return s ? s.slice(0, n) : null }

/** Ce que l'IA a lu, rangé pour la pièce */
export function lectureDe(piece: Piece, data: Record<string, unknown>, le: string): Lecture {
  const vin = String(data.vin ?? '').toUpperCase().replace(/\s/g, ''), annee = Number(data.annee)
  return { piece, plaque: plaqueSiv(data.plaque), le,
    ...(piece === 'carte_grise' ? { vin: /^[A-HJ-NPR-Z0-9]{17}$/.test(vin) ? vin : null, marque: txt(data.marque, 60), modele: txt(data.modele, 80),
      annee: Number.isInteger(annee) && annee >= 1950 && annee <= 2100 ? annee : null, adresse_carte_grise: txt(data.adresse_carte_grise, 300) } : {}) }
}

export type Decision = { quoi: 'rien' } | { quoi: 'remplacer'; champs: Record<string, unknown>; raison: string } | { quoi: 'alerte'; texte: string }

/** lectures : toutes les lectures du dossier (cartes grises et attestations) ; dossierPlaque : la plaque actuelle du dossier */
export function decision(dossierPlaque: string | null | undefined, lectures: Lecture[]): Decision {
  const recent = (a: Lecture, b: Lecture) => b.le.localeCompare(a.le)
  const cgs = lectures.filter((l) => l.piece === 'carte_grise' && l.plaque).sort(recent)
  const att = lectures.filter((l) => l.piece === 'attestation' && l.plaque).sort(recent)[0]
  const actuelle = plaqueSiv(dossierPlaque)
  let cg: Lecture | undefined, raison: string
  if (att) {
    cg = cgs.find((l) => l.plaque === att.plaque)
    if (!cg) return cgs.length ? { quoi: 'alerte', texte: `Carte grise (${cgs[0]!.plaque}) et attestation d’assurance (${att.plaque}) ne portent pas la même plaque. Vérifiez les pièces.` } : { quoi: 'rien' }
    raison = `plaque présente sur la carte grise et sur l’attestation d’assurance (${att.plaque})`
  } else {
    cg = cgs[0]
    raison = 'dernière carte grise reçue'
  }
  if (!cg || !actuelle || cg.plaque === actuelle) return { quoi: 'rien' }   // dossier sans plaque : le remplissage normal s'en charge
  return { quoi: 'remplacer', raison, champs: { plaque: cg.plaque, vin: cg.vin ?? null, marque: cg.marque ?? null, modele: cg.modele ?? null, annee: cg.annee ?? null, adresse_carte_grise: cg.adresse_carte_grise ?? null } }
}

/** 15/12/2026 : texte de l'alerte « plaque » affichée sur le dossier (jamais bloquante), ou null si tout concorde.
 *  Dernière carte grise ≠ dernière attestation ; ou, sans carte grise lisible, des attestations qui ne portent pas la même plaque. */
export function alertePlaque(lectures: Lecture[]): string | null {
  const recent = (a: Lecture, b: Lecture) => b.le.localeCompare(a.le)
  const cg = lectures.filter((l) => l.piece === 'carte_grise' && l.plaque).sort(recent)[0]
  const atts = lectures.filter((l) => l.piece === 'attestation' && l.plaque).sort(recent)
  if (cg && atts[0] && cg.plaque !== atts[0].plaque) return `La plaque n’est pas la même sur la carte grise (${cg.plaque}) et sur l’attestation d’assurance (${atts[0].plaque}).`
  const autres = [...new Set(atts.map((l) => l.plaque))]
  if (!cg && autres.length > 1) return `Les attestations d’assurance ne portent pas la même plaque (${autres.join(', ')}) et la carte grise n’est pas lisible.`
  return null
}

const KIND: Record<Piece, string> = { carte_grise: 'carte_grise_client', attestation: 'attestation_client' }
export const pieceDuSlot = (slot: string): Piece | null => (slot === 'cl_carte_grise' ? 'carte_grise' : slot === 'cl_memo_assurance' ? 'attestation' : null)

/** Range la lecture sur la pièce (docId, sinon la dernière de ce type), puis applique la décision sur le dossier. Ne lève jamais d'erreur. */
export async function verifierVehicule(url: string, H0: Record<string, string>, dossierId: string, piece: Piece, data: Record<string, unknown>, docId?: string | null): Promise<Decision | null> {
  const H = { ...H0, 'Content-Type': 'application/json' }
  try {
    const le = new Date().toISOString()
    let id = docId ?? null
    if (!id) {
      const r = await fetch(`${url}/rest/v1/dossier_documents?dossier_id=eq.${dossierId}&kind=eq.${KIND[piece]}&order=created_at.desc&limit=1&select=id`, { headers: H })
      id = r.ok ? ((await r.json()) as { id: string }[])[0]?.id ?? null : null
    }
    if (id) await fetch(`${url}/rest/v1/dossier_documents?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ lecture_ia: lectureDe(piece, data, le), lecture_ia_le: le }) })
    const [rd, rl] = await Promise.all([
      fetch(`${url}/rest/v1/dossiers?id=eq.${dossierId}&select=plaque,marque,modele`, { headers: H }),
      fetch(`${url}/rest/v1/dossier_documents?dossier_id=eq.${dossierId}&kind=in.(carte_grise_client,attestation_client)&lecture_ia=not.is.null&select=lecture_ia`, { headers: H }),
    ])
    const d = rd.ok ? ((await rd.json()) as { plaque: string | null; marque: string | null; modele: string | null }[])[0] : undefined
    if (!d) return null
    const lectures = rl.ok ? ((await rl.json()) as { lecture_ia: Lecture }[]).map((x) => x.lecture_ia).filter((l) => l && (l.piece === 'carte_grise' || l.piece === 'attestation')) : []
    const dec = decision(d.plaque, lectures)
    const evt = (texte: string) => fetch(`${url}/rest/v1/rpc/dossier_evenement`, { method: 'POST', headers: H, body: JSON.stringify({ p_dossier: dossierId, p_quoi: 'message', p_avant: 'Contrôle carte grise / assurance', p_apres: texte }) }).catch(() => undefined)
    // 15/12/2026 : l'alerte reste affichée sur le dossier (liste + fiche, CRM et saisie) tant que les pièces ne concordent pas
    const alerte = alertePlaque(lectures)
    await fetch(`${url}/rest/v1/dossiers?id=eq.${dossierId}`, { method: 'PATCH', headers: H, body: JSON.stringify(alerte ? { alerte_plaque: alerte, alerte_plaque_at: le } : { alerte_plaque: null, alerte_plaque_at: null }) }).catch(() => undefined)
    if (dec.quoi === 'alerte') {
      // une seule alerte par jour et par dossier
      const ok = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: H, body: JSON.stringify({ p_bucket: `alerte-plaque:${dossierId}`, p_limit: 1, p_window_s: 86400 }) })
      if (!ok.ok || (await ok.json()) !== false) await evt(dec.texte)
    }
    if (dec.quoi === 'remplacer') {
      const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${dossierId}`, { method: 'PATCH', headers: H, body: JSON.stringify(dec.champs) })
      if (!p.ok) { console.log(JSON.stringify({ erreur: 'verif-vehicule', status: p.status })); return dec }
      const avant = [d.plaque, [d.marque, d.modele].filter(Boolean).join(' ')].filter(Boolean).join(' · ')
      const apres = [dec.champs.plaque, [dec.champs.marque, dec.champs.modele].filter(Boolean).join(' ')].filter(Boolean).join(' · ')
      await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: H, body: JSON.stringify({ dossier_id: dossierId, action: 'plaque_carte_grise', details: { avant: d.plaque, apres: dec.champs.plaque, vehicule_avant: avant, vehicule_apres: apres, raison: dec.raison } }) }).catch(() => undefined)
      await evt(`Véhicule corrigé : ${apres} (avant : ${avant}) — ${dec.raison}. Vérifiez.`)
    }
    return dec
  } catch { console.log(JSON.stringify({ erreur: 'verif-vehicule' })); return null }
}
