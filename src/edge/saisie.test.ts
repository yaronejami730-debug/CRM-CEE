import { describe, expect, it } from 'vitest'
import { contactTest, mailBureau, parseRequete } from '../../supabase/functions/saisie-dossier/lib'

const T = 'A'.repeat(43)
const NOW = new Date('2026-11-23T10:00:00Z')
const ok = { prenom: 'Léa', nom: 'Durand', telephone: '06 12 34 56 78', email: 'Lea@Exemple.fr', elements: ['Pare-brise', 'Vitre triangulaire avant - [Gauche]'], date_sinistre: '2026-11-20', date_declaration: '', circonstances: 'Gravillon projeté par un camion sur l’autoroute A86, impact sur le pare-brise', lieu: 'Paris (75019)' }
const req = (s: Record<string, unknown>, extra: Record<string, unknown> = {}) => parseRequete(JSON.stringify({ action: 'create', token: T, saisie: s, ...extra }), NOW)

describe('formulaire de saisie (lien public)', () => {
  it('requête valide : e-mail en minuscules, date de déclaration = aujourd’hui par défaut, adresse facultative', () => {
    const r = req(ok)
    expect(r).toMatchObject({ ok: true, req: { action: 'create', robot: false, saisie: { email: 'lea@exemple.fr', adresse: null, vitrage: 'pare_brise', elements: ['Pare-brise', 'Vitre triangulaire avant - [Gauche]'] } } })
  })
  it('champs obligatoires et dates contrôlés', () => {
    expect(req({ ...ok, prenom: '' }).ok).toBe(false)
    expect(req({ ...ok, telephone: '123' }).ok).toBe(false)
    expect(req({ ...ok, email: 'pas-un-mail' }).ok).toBe(false)
    expect(req({ ...ok, elements: [] })).toMatchObject({ ok: true, req: { saisie: { elements: [], vitrage: null } } })   // facultatif (25/11/2026)
    expect(req({ ...ok, elements: ['Élément inventé'] })).toMatchObject({ ok: true, req: { saisie: { elements: [] } } })   // inconnu : ignoré
    expect(req({ ...ok, elements: ['Feu arrière (complet) - [Droite]'] })).toMatchObject({ ok: true, req: { saisie: { vitrage: null } } })   // pas un vitrage : vitrage principal vide
    // lieu du sinistre (SQL 88) : texte gardé, INSEE seulement s'il est valide
    expect(req({ ...ok, lieu: 'Meaux (77100)', lieu_insee: '77284' })).toMatchObject({ ok: true, req: { saisie: { lieu: 'Meaux (77100)', lieu_insee: '77284' } } })
    expect(req({ ...ok, lieu: 'Meaux 77100', lieu_insee: 'xx' })).toMatchObject({ ok: true, req: { saisie: { lieu: 'Meaux 77100', lieu_insee: null } } })
    expect(req({ ...ok, lieu: 'autoroute A86', lieu_insee: null }).ok).toBe(false)   // 02/12/2026 : ville ou code postal
    expect(req({ ...ok, lieu: '' }).ok).toBe(false)              // CEE : commune du logement obligatoire
    expect(req({ ...ok, circonstances: '', date_sinistre: '' }).ok).toBe(true)   // CEE : plus de sinistre
    // CEE : qualification lue en liste blanche, zone d'après la commune
    expect(req({ ...ok, lieu: 'Meaux (77100)', lieu_insee: '77284', qualif: { rfr: '30 000', nb_personnes: 3, chauffage: 'gaz', pirate: 1 } }))
      .toMatchObject({ ok: true, req: { saisie: { zone: 'idf', qualif: { rfr: 30000, nb_personnes: 3, chauffage: 'gaz', maison_individuelle: null } } } })
  })
  it('jeton obligatoire, leurre anti-robot repéré', () => {
    expect(parseRequete(JSON.stringify({ action: 'info', token: 'court' }), NOW).ok).toBe(false)
    expect(req(ok, { site: 'http://spam' })).toMatchObject({ ok: true, req: { robot: true } })
  })
  it('contact de test du propriétaire jamais bloqué comme doublon', () => {
    expect(contactTest('07 83 25 91 57', 'x@y.fr')).toBe(true)
    expect(contactTest('06 12 34 56 78', 'yaronejami26@gmail.com')).toBe(true)
    expect(contactTest('06 12 34 56 78', 'lea@x.fr')).toBe(false)
  })
  it('e-mail au bureau : numéro, client, lien envoyé ou non', () => {
    const m = mailBureau({ numero: 'D-26-0030', client: 'Léa Durand', telephone: '06 12 34 56 78', email: 'l@x.fr', elements: 'Pare-brise', dateSinistre: '20/11/2026', envoi: 'envoyé par SMS et e-mail', crmUrl: 'https://x/crm/dossiers/1', baseUrl: 'https://x' })
    expect(m.subject).toBe('Nouveau dossier D-26-0030 · Léa Durand'); expect(m.text).toContain('Lien du portail : envoyé par SMS et e-mail')
  })
})

describe('saisie : code d’accès et session de 2 heures', () => {
  it('session valable 2 h, refusée après, refusée si falsifiée ou signée avec un autre code', async () => {
    const { creerSession, sessionValide } = await import('../../supabase/functions/saisie-dossier/lib')
    const t0 = 1_800_000_000_000
    const { session } = await creerSession('jeton:3103', t0)
    expect(await sessionValide('jeton:3103', session, t0 + 3600_000)).toBe(true)
    expect(await sessionValide('jeton:3103', session, t0 + 2 * 3600_000 + 1)).toBe(false)
    expect(await sessionValide('jeton:9999', session, t0 + 1000)).toBe(false)
    expect(await sessionValide('jeton:3103', session.slice(0, -1) + (session.endsWith('A') ? 'B' : 'A'), t0 + 1000)).toBe(false)
    expect(await sessionValide('jeton:3103', `${t0 + 99 * 3600_000}.${session.split('.')[1]}`, t0)).toBe(false)
  })
  it('actions login / liste / fiche', () => {
    const T = 'a'.repeat(40)
    expect(parseRequete(JSON.stringify({ action: 'login', token: T, code: '3103' })).ok).toBe(true)
    expect(parseRequete(JSON.stringify({ action: 'login', token: T, code: 'abc' })).ok).toBe(false)
    expect(parseRequete(JSON.stringify({ action: 'liste', token: T, session: 'x' })).ok).toBe(true)
    expect(parseRequete(JSON.stringify({ action: 'fiche', token: T, session: 'x', id: 'pas-un-id' })).ok).toBe(false)
  })
})

describe('saisie : messages et pièces', () => {
  const T = 'a'.repeat(40), ID = '00000000-0000-4000-8000-000000000001'
  const p = (o: Record<string, unknown>) => parseRequete(JSON.stringify({ token: T, session: 's', id: ID, ...o }))
  it('message : texte nettoyé, vide ou trop long refusé', () => {
    const r = p({ action: 'ecrire', texte: '  Rappeler après 18 h  ' })
    expect(r.ok && r.req.action === 'ecrire' && r.req.texte).toBe('Rappeler après 18 h')
    expect(p({ action: 'ecrire', texte: '   ' }).ok).toBe(false)
    expect(p({ action: 'ecrire', texte: 'x'.repeat(2001) }).ok).toBe(false)
  })
  it('pièce : seulement doc:<uuid> ou photo:<uuid>', () => {
    expect(p({ action: 'piece', ref: `photo:${ID}` }).ok).toBe(true)
    expect(p({ action: 'piece', ref: `doc:${ID}` }).ok).toBe(true)
    expect(p({ action: 'piece', ref: '../../autre' }).ok).toBe(false)
    expect(p({ action: 'piece', ref: `photo:${ID}`, id: 'x' }).ok).toBe(false)
  })
})

describe('saisie : abonnement aux notifications', () => {
  const T = 'a'.repeat(40), K = 'B' + 'x'.repeat(86), A = 'y'.repeat(22)
  const p = (endpoint: string, p256dh = K, auth = A) => parseRequete(JSON.stringify({ action: 'abonner', token: T, session: 's', sub: { endpoint, keys: { p256dh, auth } } }))
  it('accepte les services de notification des navigateurs (Apple, Google, Mozilla)', () => {
    expect(p('https://web.push.apple.com/QAbc123').ok).toBe(true)
    expect(p('https://fcm.googleapis.com/fcm/send/abc').ok).toBe(true)
    expect(p('https://updates.push.services.mozilla.com/wpush/v2/abc').ok).toBe(true)
  })
  it('refuse toute autre adresse (la fonction ne doit pas appeler n’importe quoi) et les clés invalides', () => {
    expect(p('https://evil.example.com/push').ok).toBe(false)
    expect(p('https://push.apple.com.evil.com/x').ok).toBe(false)
    expect(p('http://web.push.apple.com/x').ok).toBe(false)
    expect(p('https://web.push.apple.com/x', 'court').ok).toBe(false)
    expect(p('https://web.push.apple.com/x', K, 'a b').ok).toBe(false)
  })
})

describe('saisie : accès par le code seul (connexion du CRM)', () => {
  it('code de 4 à 8 chiffres, sans jeton', () => {
    expect(parseRequete(JSON.stringify({ action: 'acces', code: '3103' }))).toEqual({ ok: true, req: { action: 'acces', code: '3103' } })
    expect(parseRequete(JSON.stringify({ action: 'acces', code: '31' })).ok).toBe(false)
    expect(parseRequete(JSON.stringify({ action: 'acces', code: 'abcd' })).ok).toBe(false)
  })
})

describe('saisie : e-mail d’alerte', () => {
  const T = 'a'.repeat(40)
  const p = (email: unknown) => parseRequete(JSON.stringify({ action: 'email', token: T, session: 's', email }))
  it('adresse valide ou vide (= plus d’e-mail), le reste refusé', () => {
    const r = p('  Moi@Exemple.FR ')
    expect(r.ok && r.req.action === 'email' && r.req.email).toBe('moi@exemple.fr')
    expect(p('').ok).toBe(true)
    expect(p('pas un mail').ok).toBe(false)
  })
})

describe('suivi du bureau (étape du dossier, changée depuis le lien)', () => {
  const ID = '00000000-0000-4000-8000-000000000001'
  const e = (etape: unknown) => parseRequete(JSON.stringify({ action: 'etape', token: T, session: `${Date.now() + 1000}.${'a'.repeat(64)}`, id: ID, etape }), NOW)
  it('les étapes de la liste sont acceptées, rien d’autre (plus « attente_verif » depuis le 26/11/2026)', () => {
    for (const x of ['nouveau', 'attente_documents', 'attente_verif_rg', 'intervention_planifiee', 'dossier_cee', 'attente_paiement', 'cofrac', 'termine_paye']) expect(e(x)).toMatchObject({ ok: true, req: { action: 'etape', id: ID, etape: x } })
    expect(e('attente_verif').ok).toBe(false)
    expect(e('Clos').ok).toBe(false)
    expect(e("nouveau'; drop table dossiers").ok).toBe(false)
    expect(e(null).ok).toBe(false)
  })
})

describe('saisie : plafond général par adresse IP (11/12/2026)', () => {
  it('tient l’usage normal d’un bureau (plusieurs écrans ouverts derrière une même adresse)', async () => {
    const { PLAFOND_IP_HEURE } = await import('../../supabase/functions/saisie-dossier/lib')
    // un écran ouvert : alertes + messages toutes les 10 s, agenda toutes les 20 s, liste / leads / stats toutes les minutes
    const unEcran = 360 + 360 + 180 + 3 * 60
    expect(PLAFOND_IP_HEURE).toBeGreaterThanOrEqual(4 * unEcran)
  })
})

// 12/12/2026 : « Prévenir le client ? » sur les rappels (dossier : oui par défaut ; lead : non sauf demande)
describe('saisie : rappel prévenu ou non', () => {
  const ID = '0b9b3f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b'
  const quand = new Date(Date.now() + 3 * 3600_000).toISOString()
  const lire = (o: Record<string, unknown>) => { const r = parseRequete(JSON.stringify({ token: T, session: 'x', ...o })); return r.ok ? r.req as Record<string, unknown> : null }
  it('rappel d’un dossier', () => {
    expect(lire({ action: 'rappel', id: ID, quand })?.prevenir).toBe(true)
    expect(lire({ action: 'rappel', id: ID, quand, prevenir: false })?.prevenir).toBe(false)
  })
  it('rappel d’un lead', () => {
    expect(lire({ action: 'lead', id: ID, quoi: 'etat', etat: 'rappeler', rappel: quand })?.prevenir).toBe(false)
    expect(lire({ action: 'lead', id: ID, quoi: 'etat', etat: 'rappeler', rappel: quand, prevenir: true })?.prevenir).toBe(true)
  })
})

// 12/12/2026 : rappel d'une personne qui n'est ni client ni lead
describe('saisie : rappel d’un contact libre', () => {
  const quand = new Date(Date.now() + 3 * 3600_000).toISOString()
  const lire = (o: Record<string, unknown>) => parseRequete(JSON.stringify({ action: 'rappel_contact', token: T, session: 'x', quand, ...o }))
  it('nom et téléphone obligatoires, e-mail facultatif', () => {
    expect(lire({ nom: 'Martin', telephone: '06 12 34 56 78' }).ok).toBe(true)
    expect(lire({ nom: 'Martin', telephone: '12' }).ok).toBe(false)
    expect(lire({ telephone: '06 12 34 56 78' }).ok).toBe(false)
    expect(lire({ nom: 'Martin', telephone: '0612345678', email: 'pas-un-mail' }).ok).toBe(false)
  })
  it('prévenir seulement avec un e-mail', () => {
    const a = lire({ nom: 'Martin', telephone: '0612345678', prevenir: true }), b = lire({ nom: 'Martin', telephone: '0612345678', email: 'm@x.fr', prevenir: true })
    expect(a.ok && (a.req as { prevenir: boolean }).prevenir).toBe(false)
    expect(b.ok && (b.req as { prevenir: boolean }).prevenir).toBe(true)
  })
})
