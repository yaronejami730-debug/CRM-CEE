import { describe, expect, it } from 'vitest'
import { availableChannels, codeHash, generateCode, maskEmail, maskPhone, smsText } from '../../supabase/functions/_shared/otp'
import { ALLMYSMS_URL, allMySmsForm, smsAccepted, smsConfig, smsDocumentsVerifies, validSender } from '../../supabase/functions/_shared/sms'
import { buildOtpEmail, normalizePhone } from '../../supabase/functions/send-client-link/lib'
import { parseRequest } from '../../supabase/functions/client-portal/lib'

const TOKEN = 'A'.repeat(43), SESSION = 'B'.repeat(43)
const parse = (o: unknown) => parseRequest(JSON.stringify(o))

describe('code de vérification', () => {
  it('6 chiffres, zéros conservés, tirage uniforme (valeurs trop hautes rejetées)', () => {
    expect(generateCode(() => 0)).toBe('000000'); expect(generateCode(() => 123_456)).toBe('123456'); expect(generateCode(() => 999_999)).toBe('999999')
    const seq = [4_294_900_000, 4_294_000_001, 42]; let i = 0
    expect(generateCode(() => seq[i++])).toBe('000042')   // les deux premières valeurs (≥ 4 294 000 000) sont rejetées
    for (let k = 0; k < 200; k++) expect(generateCode()).toMatch(/^\d{6}$/)
  })
  it('empreinte : liée au code, au lien et au sel ; jamais le code en clair', async () => {
    const a = await codeHash('123456', 'h'.repeat(64), 's')
    expect(a).toMatch(/^[0-9a-f]{64}$/); expect(a).not.toContain('123456')
    expect(await codeHash('123456', 'h'.repeat(64), 's')).toBe(a)
    expect(await codeHash('123457', 'h'.repeat(64), 's')).not.toBe(a)
    expect(await codeHash('123456', 'i'.repeat(64), 's')).not.toBe(a)
    expect(await codeHash('123456', 'h'.repeat(64), 't')).not.toBe(a)
  })
  it('masque le téléphone et l’e-mail', () => {
    expect(maskPhone('33612345678')).toBe('06 •• •• •• 78'); expect(maskPhone('06 12 34 56 78')).toBe('06 •• •• •• 78'); expect(maskPhone('12')).toBe('•• •• •• ••')
    expect(maskEmail('yarone@gmail.com')).toBe('y•••@gmail.com'); expect(maskEmail('pasunemail')).toBe('•••')
  })
  it('moyens proposés : SMS seulement si numéro valide ET envoi de SMS configuré ; e-mail s’il est valide', () => {
    const all = { telephone: '06 12 34 56 78', email: 'lea@x.fr', smsEnabled: true }
    expect(availableChannels(all, normalizePhone)).toEqual([{ channel: 'sms', to: '06 •• •• •• 78' }, { channel: 'email', to: 'l•••@x.fr' }])
    expect(availableChannels({ ...all, smsEnabled: false }, normalizePhone).map((c) => c.channel)).toEqual(['email'])
    expect(availableChannels({ ...all, telephone: 'abc' }, normalizePhone).map((c) => c.channel)).toEqual(['email'])
    expect(availableChannels({ ...all, email: 'nimporte' }, normalizePhone).map((c) => c.channel)).toEqual(['sms'])
    expect(availableChannels({ telephone: null, email: null, smsEnabled: true }, normalizePhone)).toEqual([])
  })
  it('SMS du code : court (un seul SMS), contient le code et la durée, demande de ne pas le communiquer', () => {
    const t = smsText('123456')
    expect(t).toContain('123456'); expect(t).toContain('10 minutes'); expect(t).toMatch(/Ne le communiquez/); expect(t.endsWith('STOP au 36180')).toBe(true); expect(t.length).toBeLessThanOrEqual(160)
  })
  it('e-mail du code : code en évidence, 10 minutes, HTML échappé', () => {
    const m = buildOtpEmail({ prenom: '<i>Léa</i>', code: '123456', baseUrl: 'https://x.fr' })
    expect(m.subject).toBe('Eco Habitat : votre code de vérification')
    expect(m.text).toContain('123456'); expect(m.html).toContain('>123456<'); expect(m.text).toContain('10 minutes'); expect(m.html).not.toContain('<i>'); expect(m.html).toContain('&lt;i&gt;')
    expect(m.html).not.toContain('<a href')
  })
})

describe('AllMySMS', () => {
  it('configuration : complète et valide, sinon le SMS n’est pas proposé', () => {
    const env = (o: Record<string, string>) => (k: string) => o[k] ?? ''
    expect(smsConfig(env({}))).toBeNull(); expect(smsConfig(env({ ALLMYSMS_LOGIN: 'a' }))).toBeNull()
    expect(smsConfig(env({ ALLMYSMS_LOGIN: 'a', ALLMYSMS_API_KEY: 'k' }))).toEqual({ login: 'a', apiKey: 'k', sender: 'ExpressPB' })
    expect(smsConfig(env({ ALLMYSMS_LOGIN: 'a', ALLMYSMS_API_KEY: 'k', ALLMYSMS_SENDER: 'Mon Entreprise' }))).toBeNull()   // émetteur invalide (espace, trop long)
    expect(validSender('ExpressPB')).toBe(true); expect(validSender('1Express')).toBe(false); expect(validSender('AB')).toBe(false); expect(validSender('ExpressPareBrise')).toBe(false)
  })
  it('requête : POST, login, clé, flux JSON avec message, émetteur et numéro international sans « + »', () => {
    expect(ALLMYSMS_URL).toBe('https://api.allmysms.com/http/9.0/sendSms/')
    const f = allMySmsForm({ login: 'lg', apiKey: 'ky', sender: 'ExpressPB' }, '33612345678', 'Bonjour')
    expect(f.get('login')).toBe('lg'); expect(f.get('apiKey')).toBe('ky'); expect(f.get('returnformat')).toBe('json')
    expect(JSON.parse(f.get('smsData')!)).toEqual({ DATA: { MESSAGE: 'Bonjour', TPOA: 'ExpressPB', SMS: [{ MOBILEPHONE: '33612345678' }] } })
  })
  it('réponse : 100 et 101 acceptés, le reste refusé', () => {
    expect(smsAccepted({ status: 100 })).toBe(true); expect(smsAccepted({ status: '101' })).toBe(true)
    expect(smsAccepted({ status: 103, statusText: 'crédit insuffisant' })).toBe(false); expect(smsAccepted(null)).toBe(false); expect(smsAccepted('x')).toBe(false)
  })
  it('modèle SMS « documents vérifiés » : texte exact', () => {
    expect(smsDocumentsVerifies()).toBe('Vos documents ont bien été vérifiés. Votre demande est prise en charge. STOP au 36180')
  })
})

describe('requêtes du suivi', () => {
  it('suivi : session facultative, ignorée si mal formée', () => {
    expect(parse({ action: 'suivi', token: TOKEN })).toEqual({ ok: true, req: { action: 'suivi', token: TOKEN, session: undefined } })
    expect(parse({ action: 'suivi', token: TOKEN, session: SESSION })).toEqual({ ok: true, req: { action: 'suivi', token: TOKEN, session: SESSION } })
    expect(parse({ action: 'suivi', token: TOKEN, session: 'x' })).toEqual({ ok: true, req: { action: 'suivi', token: TOKEN, session: undefined } })
    expect(parse({ action: 'suivi_info', token: TOKEN, session: SESSION })).toEqual({ ok: true, req: { action: 'suivi_info', token: TOKEN, session: SESSION } })
  })
  it('envoi du code : sms ou e-mail seulement', () => {
    expect(parse({ action: 'suivi_send', token: TOKEN, channel: 'sms' })).toEqual({ ok: true, req: { action: 'suivi_send', token: TOKEN, channel: 'sms' } })
    expect(parse({ action: 'suivi_send', token: TOKEN, channel: 'email' })).toMatchObject({ ok: true })
    expect(parse({ action: 'suivi_send', token: TOKEN, channel: 'fax' })).toMatchObject({ ok: false })
    expect(parse({ action: 'suivi_send', token: TOKEN })).toMatchObject({ ok: false })
  })
  it('saisie du code : exactement 6 chiffres (espaces tolérés)', () => {
    expect(parse({ action: 'suivi_verify', token: TOKEN, code: '123456' })).toEqual({ ok: true, req: { action: 'suivi_verify', token: TOKEN, code: '123456' } })
    expect(parse({ action: 'suivi_verify', token: TOKEN, code: '123 456' })).toMatchObject({ ok: true, req: { code: '123456' } })
    for (const code of ['12345', '1234567', 'abcdef', '', 123456, null]) expect(parse({ action: 'suivi_verify', token: TOKEN, code })).toMatchObject({ ok: false })
    expect(parse({ action: 'suivi_verify', token: 'court', code: '123456' })).toMatchObject({ ok: false })
  })
})
