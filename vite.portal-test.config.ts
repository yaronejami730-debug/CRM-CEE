// Dev uniquement : faux serveur du portail client (en mémoire), aucune base ni Supabase. Hors du dépôt.
import { defineConfig, mergeConfig, type Plugin } from 'vite'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import base from './vite.config'
import { availableChannels, codeHash, generateCode, maskEmail, smsText } from './supabase/functions/_shared/otp.ts'
import { sendAllMySms, smsConfig } from './supabase/functions/_shared/sms.ts'
import { normalizePhone } from './supabase/functions/send-client-link/lib.ts'

// Clé d'accès : sans elle (cookie ou ?k=), tout est refusé, y compris via le tunnel public.
const KEYFILE = '/private/tmp/claude-501/-Users-yarone-Express-parebrise/abda78e1-cdd9-4419-ad81-cc49c1d2bca3/scratchpad/demo-key.txt'
if (!existsSync(KEYFILE)) writeFileSync(KEYFILE, randomBytes(12).toString('hex'))
const KEY = readFileSync(KEYFILE, 'utf8').trim()
const LABELS: Record<string, string> = { cl_carte_grise: 'Carte grise', cl_memo_assurance: 'Attestation d’assurance', cl_bris_2: 'Photo : gros plan', cl_bris_1: 'Photo : plan large', cl_bris_3: 'Photo : intérieur' }
const DEMO = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Démo conseiller</title>
<style>body{margin:0;font:15px/1.4 system-ui;background:#EEF2F8;color:#0B2A5B;display:flex;gap:24px;padding:24px;flex-wrap:wrap;justify-content:center}
h1{font-size:18px;margin:0 0 4px}.p{background:#fff;border-radius:14px;padding:18px;width:330px;box-shadow:0 1px 4px #0001}.s{font-size:13px;color:#5B6B85}
.r{display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid #E6EBF3}.r i{width:22px;height:22px;border-radius:50%;background:#E6EBF3;display:grid;place-items:center;font-style:normal;font-size:13px;color:#fff;flex:none}.r.ok i{background:#157A53}.r.ok{color:#157A53}
button{font:inherit;border:1px solid #C9D3E3;background:#fff;border-radius:8px;padding:8px 10px;margin:4px 4px 0 0;cursor:pointer;color:#0B2A5B}button.m{background:#17428F;color:#fff;border-color:#17428F}
iframe{width:390px;height:780px;border:10px solid #0B2A5B;border-radius:34px;background:#fff}b.t{display:block;margin:14px 0 4px}</style></head><body>
<div class="p"><h1>Vue conseiller (démo)</h1><div class="s">Données fictives. Ce que le client a fait, en direct :</div><div id="l"></div>
<b class="t">Aller directement à</b>
<button class="m" onclick="go('/mock/reset')">Repartir de zéro</button><button onclick="go('/mock/avance')">Étape photos</button><button onclick="go('/mock/presque')">Avant « Enregistrer »</button><button onclick="go('/mock/fini','/c/test')">Confirmation</button><button onclick="go('/mock/fini','/suivi/test')">Suivi du dossier</button><button class="m" onclick="go('/mock/fini','/suivi/verif')">Suivi avec code</button></div>
<iframe id="f" src="/c/test"></iframe>
<script>const f=document.getElementById('f');
async function go(m,u){await fetch(m);f.src=u||'/c/test'}
async function tick(){const e=await (await fetch('/mock/etat')).json();document.getElementById('l').innerHTML=e.lignes.map(x=>'<div class="r '+(x.ok?'ok':'')+'"><i>'+(x.ok?'✓':'')+'</i>'+x.t+(x.v?' <span class="s">· '+x.v+'</span>':'')+'</div>').join('')}
tick();setInterval(tick,1500)</script></body></html>`
const SLOTS = ['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_2', 'cl_bris_1', 'cl_bris_3']
const fresh = () => ({ adresse: '' as string, form: { assureur: null as string | null, date_sinistre: null as string | null, vitrage: 'pare_brise' }, docs: {} as Record<string, { buf: Buffer; mime: string }>, declared_at: null as string | null })
let db = fresh()
// Démo de la vérification par code : le lien /suivi/verif demande un code. Le SMS part VRAIMENT (AllMySMS, identifiants du fichier .env.sms, numéro DEMO_PHONE) ; l'e-mail est simulé (code affiché dans le panneau de gauche).
const envSms = (): Record<string, string> => { try { return Object.fromEntries(readFileSync('.env.sms', 'utf8').split('\n').map((l) => l.split('=')).filter((p) => p[0] && p[1]).map(([k, ...v]) => [k.trim(), v.join('=').trim()])) } catch { return {} } }
const OTP = { hash: '', tries: 0, sentAt: 0, sessions: new Set<string>(), mailCode: '', preset: false }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())

function state() {
  const slots = SLOTS.map((slot) => ({ slot, photos: db.docs[slot] ? 1 : 0, statut: db.docs[slot] ? 'recue' : 'manquante' }))
  const recus = slots.filter((s) => s.photos && ['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1'].includes(s.slot)).length   // 3 pièces obligatoires (SQL 70)
  return { form: db.form, renseigne: { adresse: !!db.adresse }, completude: { recus, attendus: 3, form_ok: !!db.form.assureur, date_ok: !!db.form.date_sinistre, slots }, expires_at: new Date(Date.now() + 7 * 864e5).toISOString(), declared_at: db.declared_at }
}
const body = (req: import('http').IncomingMessage) => new Promise<Buffer>((ok) => { const c: Buffer[] = []; req.on('data', (d) => c.push(d)); req.on('end', () => ok(Buffer.concat(c))) })

const mock = (): Plugin => ({
  name: 'mock-portail',
  enforce: 'pre',
  transform(code, id) {   // adresse relative : marche depuis localhost comme depuis le tunnel
    if (id.endsWith('/src/supabase.ts')) return "export { supabase } from '/admin-test/fake-supabase.ts'"
    if (id.endsWith('/src/portal/api.ts')) return code.replace('`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/client-portal`', "'/mock/functions/v1/client-portal'")
  },
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const u = new URL(req.url ?? '/', 'http://x')
      if (u.searchParams.get('k') === KEY) { res.setHeader('set-cookie', `demo=${KEY}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`); u.searchParams.delete('k'); res.statusCode = 302; res.setHeader('location', u.pathname + u.search); res.end(); return }
      if (!(req.headers.cookie ?? '').split(/;\s*/).includes(`demo=${KEY}`)) { res.statusCode = 403; res.setHeader('content-type', 'text/plain; charset=utf-8'); res.end('Accès privé.'); return }
      if (u.pathname === '/demo') { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(DEMO); return }
      if (u.pathname === '/mock/etat') {
        const f = db.form, d = db.docs
        const lignes = [...(OTP.mailCode ? [{ t: 'Code reçu par e-mail (simulé)', ok: true, v: OTP.mailCode }] : []), { t: 'Date du sinistre', ok: !!f.date_sinistre, v: f.date_sinistre }, { t: 'Assureur', ok: !!f.assureur, v: f.assureur }, ...SLOTS.map((k) => ({ t: LABELS[k], ok: !!d[k], v: '' })), { t: 'Déclaration enregistrée', ok: !!db.declared_at, v: '' }]
        res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ lignes })); return
      }
      if (req.url?.startsWith('/mock/preset-code')) {   // démo : code déjà envoyé par e-mail (hors de ce serveur) ; le bouton « e-mail » le garde au lieu d'en générer un autre
        const c = new URL(req.url, 'http://x').searchParams.get('c') ?? ''
        OTP.hash = await codeHash(c, 'verif', 'demo'); OTP.tries = 0; OTP.sentAt = 0; OTP.preset = /^\d{6}$/.test(c); OTP.mailCode = ''; res.end('ok'); return
      }
      if (req.url === '/mock/reset') { db = fresh(); res.end('ok'); return }
      if (req.url === '/mock/presque') {   // tout est prêt, reste « Enregistrer ma déclaration »
        db = fresh()
        const img = readFileSync('/Users/yarone/Express parebrise/public/exemples/pare-brise-plan_large.jpg')
        db.form.date_sinistre = today(); db.form.assureur = 'AXA'; db.adresse = '12 rue de la Paix 75002 Paris'
        for (const sl of SLOTS) db.docs[sl] = { buf: img, mime: 'image/jpeg' }
        res.end('ok'); return
      }
      if (req.url === '/mock/fini') {   // tout est fait et déclaré : écran de confirmation
        db = fresh()
        const img = readFileSync('/Users/yarone/Express parebrise/public/exemples/pare-brise-plan_large.jpg')
        db.form.date_sinistre = today(); db.form.assureur = 'AXA'; db.adresse = '12 rue de la Paix 75002 Paris'
        for (const sl of SLOTS) db.docs[sl] = { buf: img, mime: 'image/jpeg' }
        db.declared_at = new Date().toISOString()
        res.end('ok'); return
      }
      if (req.url === '/mock/avance') {   // date + assureur + carte grise + attestation déjà faites : on arrive aux photos
        db = fresh()
        const img = readFileSync('/Users/yarone/Express parebrise/public/exemples/pare-brise-plan_large.jpg')
        db.form.date_sinistre = today(); db.form.assureur = 'AXA'
        db.docs.cl_carte_grise = { buf: img, mime: 'image/jpeg' }; db.docs.cl_memo_assurance = { buf: img, mime: 'image/jpeg' }
        res.end('ok'); return
      }
      if (!req.url?.startsWith('/mock/functions/v1/client-portal')) return next()
      const send = (code: number, j: unknown) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(j)) }
      const raw = await body(req)
      const ct = String(req.headers['content-type'] ?? '')
      await new Promise((r) => setTimeout(r, 400))
      if (!ct.includes('json')) {   // dépôt d'une pièce
        const slot = String(req.headers['x-portal-slot'] ?? '')
        if (!SLOTS.includes(slot)) return send(400, { error: 'Pièce inconnue.' })
        db.docs[slot] = { buf: raw, mime: ct }
        return send(200, state())
      }
      const j = JSON.parse(raw.toString() || '{}') as { action: string; form?: Record<string, string>; slot?: string }
      if (j.action === 'state' || j.action === 'ping') return send(200, state())
      if (j.action === 'save') {
        const d = j.form?.date_sinistre
        if (d) { if (d > today()) return send(400, { error: 'La date ne peut pas être dans le futur.' }); db.form.date_sinistre = d }
        if (j.form?.assureur) db.form.assureur = j.form.assureur
        if (j.form?.adresse) db.adresse = j.form.adresse
        return send(200, state())
      }
      if (j.action === 'doc') { const d = db.docs[j.slot ?? '']; if (!d) return send(404, { error: 'Pièce indisponible.' }); res.setHeader('content-type', d.mime); res.end(d.buf); return }
      if (j.action === 'declare') { db.declared_at = db.declared_at ?? new Date().toISOString(); return send(200, { ...state(), declared_at: db.declared_at, suivi_link: '/suivi/test' }) }
      const need = (j as { token?: string }).token === 'verif'
      const sess = (j as { session?: string }).session ?? ''
      if (need && j.action === 'suivi_info') {
        const e = envSms(), cfg = smsConfig((k) => e[k] ?? ''), tel = e.DEMO_PHONE ?? ''
        return send(200, { required: true, verified: OTP.sessions.has(sess), channels: availableChannels({ telephone: tel, email: OTP.preset ? 'yaronejami730@gmail.com' : 'lea@exemple.fr', smsEnabled: !!cfg && !!tel }, normalizePhone) })
      }
      if (need && j.action === 'suivi_send') {
        if (Date.now() - OTP.sentAt < 60_000) return send(429, { error: 'Patientez une minute avant de demander un nouveau code.' })
        const ch = (j as { channel?: string }).channel, e = envSms(), cfg = smsConfig((k) => e[k] ?? ''), code = generateCode()
        if (!(OTP.preset && ch === 'email')) { OTP.hash = await codeHash(code, 'verif', 'demo'); OTP.tries = 0; OTP.sentAt = Date.now(); OTP.mailCode = ''; OTP.preset = false }
        if (ch === 'sms') {
          const to = normalizePhone(e.DEMO_PHONE)
          if (!cfg || !to || !(await sendAllMySms(cfg, to, smsText(code)))) return send(502, { error: 'L’envoi du code a échoué. Réessayez dans une minute ou choisissez l’autre moyen.' })
          return send(200, { ok: true, to: '07 •• •• •• 57', channel: 'sms' })
        }
        if (OTP.preset) { OTP.sentAt = Date.now(); return send(200, { ok: true, to: maskEmail('yaronejami730@gmail.com'), channel: 'email' }) }   // le vrai e-mail a déjà été envoyé
        OTP.mailCode = code
        return send(200, { ok: true, to: maskEmail('lea@exemple.fr'), channel: 'email' })
      }
      if (need && j.action === 'suivi_verify') {
        const c = String((j as { code?: string }).code ?? '')
        if (!OTP.hash || OTP.tries >= 5) return send(403, { error: 'Code expiré ou trop d’essais. Demandez un nouveau code.', locked: true })
        OTP.tries += 1
        if ((await codeHash(c, 'verif', 'demo')) !== OTP.hash) return send(403, { error: `Code incorrect. Il vous reste ${5 - OTP.tries} essai${5 - OTP.tries > 1 ? 's' : ''}.` })
        const session = randomBytes(32).toString('base64url'); OTP.sessions.add(session); OTP.hash = ''
        return send(200, { session, expires_at: new Date(Date.now() + 12 * 3600e3).toISOString() })
      }
      if (need && j.action === 'suivi' && !OTP.sessions.has(sess)) return send(401, { error: 'Vérification requise.', otp: true })
      if (j.action === 'suivi') {
        const tk = (j as { token?: string }).token ?? ''
        const dec = db.declared_at ?? new Date().toISOString(), jour = tk === 'planifie', fin = tk === 'termine', sans = tk === 'sanscalibrage'
        const iso = (n: number) => new Date(Date.now() + n * 864e5).toISOString()
        return send(200, { numero: 'D-26-0007', prenom: 'Léa', annule: false, expires_at: iso(300), etapes: [
          { key: 'declaration', label: 'Déclaration', etat: 'fait', date: dec },
          { key: 'intervention', label: 'Intervention', etat: 'fait', date: iso(fin ? -2 : jour ? 0 : 3), creneau: 'matin', realisee: fin, en_cours: jour },
          { key: 'calibrage', label: 'Calibrage', etat: sans ? 'non_requis' : fin ? 'fait' : 'a_venir', date: fin ? iso(-2) : null, realisee: fin },
          { key: 'cloture', label: 'Clôture', etat: fin ? 'fait' : 'a_venir', date: fin ? iso(-1) : null }] })
      }
      send(400, { error: 'Action inconnue.' })
    })
  },
})
export default mergeConfig(base, defineConfig({ plugins: [mock()], server: { allowedHosts: true } }))
