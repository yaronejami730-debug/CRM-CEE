// Envoie un SMS de test par AllMySMS depuis cet ordinateur. Les identifiants sont lus dans le fichier local « .env.sms » (ignoré par Git), jamais dans la commande.
// Usage : node --experimental-strip-types scripts/sms-test.mts <numéro> [verifies|code] [--dry]
//   verifies (défaut) : « Vos documents ont bien été vérifiés. Votre demande est prise en charge. »
//   code              : le SMS du code de vérification (code fictif 123456)
//   --dry             : affiche ce qui serait envoyé, sans rien envoyer
import { existsSync, readFileSync } from 'node:fs'
import { allMySmsForm, smsAccepted, smsConfig, smsDocumentsVerifies, ALLMYSMS_URL } from '../supabase/functions/_shared/sms.ts'
import { smsText } from '../supabase/functions/_shared/otp.ts'
import { normalizePhone } from '../supabase/functions/send-client-link/lib.ts'

const args = process.argv.slice(2), dry = args.includes('--dry'), rest = args.filter((a) => !a.startsWith('--'))
const [numero, kind = 'verifies'] = rest
if (!numero) { console.log('Usage : node --experimental-strip-types scripts/sms-test.mts <numéro> [verifies|code] [--dry]'); process.exit(1) }
const to = normalizePhone(numero)
if (!to) { console.log('Numéro invalide. Exemple : 06 12 34 56 78'); process.exit(1) }
if (!existsSync('.env.sms')) { console.log('Fichier .env.sms introuvable. Crée-le à la racine du projet avec 3 lignes :\nALLMYSMS_LOGIN=...\nALLMYSMS_API_KEY=...\nALLMYSMS_SENDER=ExpressPB'); process.exit(1) }
const env: Record<string, string> = {}
for (const l of readFileSync('.env.sms', 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '') }
const cfg = smsConfig((k) => env[k] ?? '')
if (!cfg) { console.log('Identifiants incomplets ou expéditeur invalide (3 à 11 lettres/chiffres, commence par une lettre).'); process.exit(1) }
const text = kind === 'code' ? smsText('123456') : smsDocumentsVerifies()
console.log(`Destinataire : ${to.slice(0, 4)}•••••${to.slice(-2)}\nExpéditeur   : ${cfg.sender}\nMessage      : ${text}`)
if (dry) { console.log('(simulation : rien n’est envoyé)'); process.exit(0) }
const r = await fetch(ALLMYSMS_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: allMySmsForm(cfg, to, text) })
const j = (await r.json().catch(() => null)) as Record<string, unknown> | null
console.log(smsAccepted(j) ? `✓ SMS accepté par AllMySMS (statut ${j?.status}). Il arrive dans quelques secondes.` : `✗ Refusé : statut ${j?.status ?? r.status} ${j?.statusText ?? ''}`)
