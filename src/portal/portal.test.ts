import { describe, expect, it } from 'vitest'
import { generateToken, sha256Hex, TOKEN_RE } from '../../supabase/functions/_shared/token'
import { formatPlate, ipKey, isJpeg, parseForm, parseMeta, parseRequest, SLOT_RE, validateDateSinistre } from '../../supabase/functions/client-portal/lib'
import { brevoEmailPayload, brevoSmsPayload, buildDeclaredEmail, buildEmail, buildSms, normalizePhone, parseSend, portalLink, validSmsSender } from '../../supabase/functions/send-client-link/lib'
import { fitSize } from './image'

describe('jeton du lien client', () => {
  it('43 caractères base64url, aléatoire à chaque appel', () => {
    const a = generateToken(), b = generateToken()
    expect(a).toMatch(TOKEN_RE); expect(a).toHaveLength(43); expect(a).not.toBe(b)
  })
  it('utilise 32 octets (256 bits) et rien d\'autre que l\'aléa fourni', () => {
    expect(generateToken(() => new Uint8Array(32))).toBe('A'.repeat(43))
    expect(generateToken(() => new Uint8Array(32).fill(255))).toBe('_'.repeat(42) + '8')
  })
  it('l\'empreinte est un SHA-256 hexadécimal connu, jamais le jeton', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    const t = generateToken(); expect(await sha256Hex(t)).toMatch(/^[0-9a-f]{64}$/); expect(await sha256Hex(t)).not.toContain(t)
  })
  it('refuse un jeton mal formé', () => {
    for (const bad of ['', 'court', 'x'.repeat(44), 'a'.repeat(42) + '!', '../' + 'a'.repeat(40)]) expect(TOKEN_RE.test(bad)).toBe(false)
  })
})

describe('portail : formulaire', () => {
  it('nettoie, normalise et ne garde que les champs connus', () => {
    const r = parseForm({ nom: '  Durand ', email: 'LEA@Mail.FR', immatriculation: 'ab 123 cd', vin: 'vf1abcdefgh123456', telephone: '06 12 34 56 78', statut: 'Clos', montant: 5, technicien_id: 'x' })
    expect(r).toEqual({ ok: true, form: { nom: 'Durand', email: 'lea@mail.fr', immatriculation: 'AB-123-CD', vin: 'VF1ABCDEFGH123456', telephone: '06 12 34 56 78' } })
  })
  it('ignore les valeurs vides (elles n\'effacent rien)', () => {
    expect(parseForm({ nom: '', prenom: '   ', adresse: null })).toEqual({ ok: true, form: {} })
  })
  it('refuse les valeurs invalides, avec un message en français', () => {
    const msg = (o: object) => { const r = parseForm(o); return r.ok ? '' : r.error }
    expect(msg({ email: 'x' })).toMatch(/e-mail/)
    expect(msg({ telephone: 'abc' })).toMatch(/téléphone/)
    expect(msg({ immatriculation: '12' })).toMatch(/AA-123-AA/)
    expect(msg({ vin: 'IOQIOQIOQIOQIOQIO' })).toMatch(/VIN/)
    expect(msg({ nom: 'x'.repeat(121) })).toMatch(/trop long/)
    expect(msg({ nom: 123 })).toMatch(/invalide/)
    expect(msg([])).toMatch(/invalide/)
  })
  it('formatPlate', () => { expect(formatPlate('ab123cd')).toBe('AB-123-CD'); expect(formatPlate('a')).toBe('A') })
  it('date du sinistre : ISO, pas dans le futur (Paris), 2 ans au plus ; contexte_sinistre et vitrage ne viennent plus du client', () => {
    const today = '2026-10-22'
    expect(parseForm({ date_sinistre: '2026-10-20', contexte_sinistre: 'Gravillon', vitrage: 'lunette_arriere' }, today)).toEqual({ ok: true, form: { date_sinistre: '2026-10-20' } })
    expect(parseForm({ date_sinistre: '2026-10-22' }, today)).toEqual({ ok: true, form: { date_sinistre: '2026-10-22' } })
    // étape 85 : déjà déclaré ? oui → date donnée ; non → aujourd'hui. Jamais avant le sinistre ni dans le futur
    expect(parseForm({ date_sinistre: '2026-10-20', date_declaration: '2026-10-21' }, today)).toEqual({ ok: true, form: { date_sinistre: '2026-10-20', date_declaration: '2026-10-21' } })
    expect(parseForm({ date_sinistre: '2026-10-20', date_declaration: '2026-10-19' }, today)).toMatchObject({ ok: false, error: expect.stringMatching(/précéder/) })
    expect(parseForm({ date_declaration: '2026-10-23' }, today)).toMatchObject({ ok: false, error: expect.stringMatching(/futur/) })
    const msg = (o: object) => { const r = parseForm(o, today); return r.ok ? '' : r.error }
    expect(msg({ date_sinistre: '2026-10-23' })).toMatch(/futur/)
    expect(msg({ date_sinistre: '2024-10-21' })).toMatch(/Vérifiez/)
    expect(msg({ date_sinistre: '2026-02-30' })).toMatch(/date valide/)
    expect(msg({ date_sinistre: '20/10/2026' })).toMatch(/date valide/)
    expect(msg({ date_sinistre: '2026-10-20T00:00:00Z' })).toMatch(/date valide/)
    expect(validateDateSinistre('2024-10-22', today)).toBeNull(); expect(validateDateSinistre('2024-10-21', today)).toBe('Vérifiez la date.')
  })
  it('métadonnées de qualité (x-portal-meta) : liste blanche, bornes, 2 Ko ; sinon ignorées', () => {
    expect(parseMeta(JSON.stringify({ w: 2400, h: 1800.4, mode: 'galerie', nettete: 0.1234, lumi: 300, crames: -1, alertes: ['flou', 'x', 'flou', 'sombre'], quand_meme: true, source_px: [4032, 3024], evil: 1 })))
      .toEqual({ w: 2400, h: 1800, mode: 'galerie', nettete: 0.123, lumi: 255, crames: 0, alertes: ['flou', 'sombre'], quand_meme: true, source_px: [4032, 3024] })
    expect(parseMeta(JSON.stringify({ mode: 'drone', w: 'x', alertes: 'flou', source_px: [1] }))).toBeNull()
    expect(parseMeta('{"w":' + '1'.repeat(3000) + '}')).toBeNull(); expect(parseMeta('pas du json')).toBeNull(); expect(parseMeta(null)).toBeNull(); expect(parseMeta('[1]')).toBeNull()
  })
})

describe('portail : requêtes', () => {
  const token = 'a'.repeat(43)
  it('accepte état et enregistrement', () => {
    expect(parseRequest(JSON.stringify({ action: 'state', token }))).toEqual({ ok: true, req: { action: 'state', token } })
    expect(parseRequest(JSON.stringify({ action: 'ping', token }))).toEqual({ ok: true, req: { action: 'ping', token } })
    expect(parseRequest(JSON.stringify({ action: 'declare', token }))).toEqual({ ok: true, req: { action: 'declare', token } })
    expect(parseRequest(JSON.stringify({ action: 'suivi', token }))).toEqual({ ok: true, req: { action: 'suivi', token } })
    expect(parseRequest(JSON.stringify({ action: 'doc', token, slot: 'cl_carte_grise' }))).toEqual({ ok: true, req: { action: 'doc', token, slot: 'cl_carte_grise' } })
    expect(parseRequest(JSON.stringify({ action: 'doc', token, slot: 'facture' }))).toMatchObject({ ok: false })
    expect(parseRequest(JSON.stringify({ action: 'save', token, form: { nom: 'A' } }))).toEqual({ ok: true, req: { action: 'save', token, form: { nom: 'A' } } })
  })
  it('refuse jeton invalide, action inconnue, JSON cassé et corps énorme', () => {
    expect(parseRequest(JSON.stringify({ action: 'state', token: 'x' })).ok).toBe(false)
    expect(parseRequest(JSON.stringify({ action: 'delete', token })).ok).toBe(false)
    expect(parseRequest('{pas du json').ok).toBe(false)
    expect(parseRequest('x'.repeat(20_000)).ok).toBe(false)
    expect(parseRequest(JSON.stringify({ action: 'save', token, form: { email: 'zzz' } })).ok).toBe(false)
  })
  it('pièces autorisées', () => {
    for (const s of ['cl_vin', 'cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_6']) expect(SLOT_RE.test(s)).toBe(true)
    for (const s of ['cl_bris_7', 'av_face', 'cl_vin2', '', 'cl_../x']) expect(SLOT_RE.test(s)).toBe(false)
  })
  it('seuls les JPEG sont acceptés', () => {
    expect(isJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe(true)
    expect(isJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0]))).toBe(false)
    expect(isJpeg(new Uint8Array([0xff, 0xd8]))).toBe(false)
    expect(isJpeg(new TextEncoder().encode('<html><script>alert(1)</script>'))).toBe(false)
  })
  it('l\'adresse IP n\'est jamais conservée : empreinte salée, stable, dernière adresse de la liste (celle de la plate-forme)', async () => {
    const a = await ipKey('10.0.0.1, 203.0.113.7', 'sel'), b = await ipKey('203.0.113.7', 'sel')
    expect(a).toBe(b); expect(a).toMatch(/^[0-9a-f]{32}$/); expect(a).not.toContain('203'); expect(await ipKey('203.0.113.7', 'autre')).not.toBe(a)
  })
})

describe('envoi du lien : requête et messages', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  it('valide la requête', () => {
    // un seul lien par dossier (22/11/2026) : 90 jours par défaut ; « voir » et « régénérer » sont des demandes explicites
    expect(parseSend({ dossier_id: id })).toMatchObject({ ok: true, req: { dossier_id: id, sms: false, ttl_days: 90, voir: false, regenerer: false } })
    expect(parseSend({ dossier_id: id, sms: true, ttl_days: 14 })).toMatchObject({ ok: true, req: { dossier_id: id, sms: true, ttl_days: 14 } })
    expect(parseSend({ dossier_id: id, voir: true })).toMatchObject({ ok: true, req: { voir: true } })
    expect(parseSend({ dossier_id: id, regenerer: 'oui' }).ok).toBe(false)
    for (const bad of [null, {}, { dossier_id: 'x' }, { dossier_id: id, ttl_days: 0 }, { dossier_id: id, ttl_days: 91 }, { dossier_id: id, ttl_days: 1.5 }, { dossier_id: id, sms: 'oui' }])
      expect(parseSend(bad).ok).toBe(false)
  })
  it('numéros français → format Brevo', () => {
    expect(normalizePhone('06 12 34 56 78')).toBe('33612345678')
    expect(normalizePhone('+33 6 12 34 56 78')).toBe('33612345678')
    expect(normalizePhone('0033612345678')).toBe('33612345678')
    expect(normalizePhone('abc')).toBeNull(); expect(normalizePhone('12')).toBeNull(); expect(normalizePhone(null)).toBeNull()
  })
  it('lien : /c/<jeton>, sans double barre', () => {
    expect(portalLink('https://app.expresspb.fr/', 'T')).toBe('https://app.expresspb.fr/c/T')
    expect(portalLink('https://app.expresspb.fr', 'T')).toBe('https://app.expresspb.fr/c/T')
  })
  it('e-mail en français, avec le lien et l\'échéance, sans mention des plateformes internes', () => {
    const m = buildEmail({ prenom: 'Léa', link: 'https://x.fr/c/TOKEN', expires: new Date('2026-11-03T12:00:00Z') })
    expect(m.subject).toMatch(/Eco Habitat/)
    expect(m.text).toContain('Bonjour Léa,'); expect(m.text).toContain('https://x.fr/c/TOKEN'); expect(m.text).toMatch(/3 novembre 2026/)
    expect(m.html).toContain('href="https://x.fr/c/TOKEN"')
    for (const s of [m.subject, m.text, m.html, buildSms({ link: 'https://x.fr/c/T' })]) expect(s).not.toMatch(/glass ?connect|remplacement/i)
    // le SMS du lien portail est le seul SMS qui contient un lien
    expect(buildSms({ link: 'https://x.fr/c/T' })).toContain('https://x.fr/c/T')
    // mail simple : la liste des documents à fournir et le bouton, aucune mention de cadeaux ni de montant
    expect(m.text).toContain('Pour démarrer votre dossier, merci de préparer :\n1. Votre avis d’impôt, scannée si possible\n2. Votre taxe foncière (très important)\n3. La date du sinistre\n4. Une photo du pare-brise en entier')
    expect(m.text).toContain('J’accède à mon portail : https://x.fr/c/TOKEN'); expect(m.html).toContain('J’accède à mon portail')
    expect(m.html.match(/<ol[\s\S]*<\/ol>/)![0].match(/<li /g)).toHaveLength(4)
    expect(m.subject + m.text + m.html).not.toMatch(/cadeau|1[\s\u00a0]?000|500 €|€/i)
  })
  it('e-mail de confirmation : remerciement, numéro, bouton de suivi, sans accès aux documents', () => {
    const m = buildDeclaredEmail({ prenom: 'Léa', numero: 'D-26-0007', suiviLink: 'https://x.fr/suivi/T', baseUrl: 'https://x.fr' })
    expect(m.subject).toContain('D-26-0007'); expect(m.text).toContain('Un conseiller Réseauglass va vous recontacter afin de prendre en charge votre déclaration : il vérifiera vos garanties et le prix de votre franchise, puis organisera votre intervention.'); expect(m.text).toContain('Cet appel se fera à trois : vous, votre conseiller Réseauglass et votre assurance, tous en même temps sur la même ligne.'); expect(m.text).not.toMatch(/conférence/); expect(m.text).not.toContain('Merci d’avoir déclaré'); expect(m.html).toContain('href="https://x.fr/suivi/T"'); expect(m.html).toContain('Suivre mon sinistre')
    expect(m.html + m.text).not.toMatch(/assureur|accord|montant/i)
  })
  it('échappe le HTML du prénom', () => {
    const m = buildEmail({ prenom: '<img src=x onerror=alert(1)>', link: 'https://x.fr/c/T', expires: new Date() })
    expect(m.html).not.toContain('<img src=x'); expect(m.html).toContain('&lt;img')
  })
  it('charges utiles Brevo', () => {
    const mail = buildEmail({ link: 'https://x.fr/c/T', expires: new Date() })
    expect(brevoEmailPayload({ senderName: 'EPB', senderEmail: 'no-reply@x.fr', to: 'a@b.fr', toName: 'A', mail })).toMatchObject({ sender: { name: 'EPB', email: 'no-reply@x.fr' }, to: [{ email: 'a@b.fr', name: 'A' }], subject: mail.subject })
    expect(brevoSmsPayload({ sender: 'EXPRESSPB', recipient: '33612345678', content: 'c' })).toMatchObject({ type: 'transactional', recipient: '33612345678' })
    expect(validSmsSender('EXPRESSPB')).toBe(true); expect(validSmsSender('Eco Habitat')).toBe(false); expect(validSmsSender('ab')).toBe(false)
  })
})

describe('image du client', () => {
  it('réduit sans déformer ni agrandir', () => {
    expect(fitSize(4800, 3200)).toEqual({ w: 2400, h: 1600 })
    expect(fitSize(1000, 500)).toEqual({ w: 1000, h: 500 })
    expect(fitSize(1, 1)).toEqual({ w: 1, h: 1 })
  })
})

describe('suivi du lien (étape 74)', () => {
  const T = 'A'.repeat(43)
  it('événements acceptés seulement avec une étape connue', async () => {
    const { parseRequest } = await import('../../supabase/functions/client-portal/lib')
    expect(parseRequest(JSON.stringify({ action: 'event', token: T, kind: 'passe', detail: 'carte_grise' }))).toMatchObject({ ok: true, req: { action: 'event', kind: 'passe', detail: 'carte_grise' } })
    expect(parseRequest(JSON.stringify({ action: 'event', token: T, kind: 'whatsapp', detail: 'assurance' }))).toMatchObject({ ok: true })
    expect(parseRequest(JSON.stringify({ action: 'event', token: T, kind: 'passe', detail: 'Jean Dupont 06…' })).ok).toBe(false)
    expect(parseRequest(JSON.stringify({ action: 'event', token: T, kind: 'autre', detail: 'date' })).ok).toBe(false)
  })
})

describe('navigateur intégré (Gmail, Facebook…) repéré pour conseiller Safari', () => {
  it('Gmail / Facebook sur iPhone oui ; Safari, Chrome iOS, Android non', async () => {
    const { navigateurIntegre } = await import('./PortalPage')
    expect(navigateurIntegre('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148')).toBe(true)
    expect(navigateurIntegre('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0]')).toBe(true)
    expect(navigateurIntegre('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1')).toBe(false)
    expect(navigateurIntegre('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0 Mobile/15E148 Safari/604.1')).toBe(false)
    expect(navigateurIntegre('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36')).toBe(false)
  })
})
