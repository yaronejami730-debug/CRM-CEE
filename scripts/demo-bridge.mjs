// Pont local de démonstration : le CRM de démo et l'app mobile de démo se parlent par ici (propositions de rendez-vous). Rien ne touche la vraie base.
// Lancer : node scripts/demo-bridge.mjs   (écoute sur le port 8787, toutes les interfaces du Mac)
import http from 'node:http'
import { randomUUID } from 'node:crypto'
const rows = []
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS' }
const send = (res, code, body) => { res.writeHead(code, { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)) }
const lire = (req) => new Promise((ok) => { let d = ''; req.on('data', (c) => { d += c; if (d.length > 20000) req.destroy() }); req.on('end', () => { try { ok(JSON.parse(d || '{}')) } catch { ok({}) } }) })
http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {})
  const [, ressource, id] = (req.url ?? '/').split('?')[0].split('/')
  if (ressource !== 'propositions') return send(res, 404, { error: 'inconnu' })
  if (req.method === 'GET') return send(res, 200, rows)
  if (req.method === 'POST') {
    const b = await lire(req)
    rows.forEach((r) => { if (r.dossier_id === b.dossier_id && r.statut === 'en_attente') r.statut = 'annule' })   // une seule proposition en attente par dossier
    const r = { id: randomUUID(), statut: 'en_attente', motif_refus: null, repondu_at: null, created_at: new Date().toISOString(), ...b }
    rows.unshift(r); console.log('proposition', r.date_rdv, r.heure_debut, r.commune); return send(res, 200, r)
  }
  if (req.method === 'PATCH' && id) {
    const r = rows.find((x) => x.id === id); if (!r) return send(res, 404, { error: 'introuvable' })
    const b = await lire(req); if (b.statut && r.statut !== 'en_attente' && b.statut !== 'annule') return send(res, 409, { error: 'deja_repondu' })
    Object.assign(r, b, b.statut === 'accepte' || b.statut === 'refuse' ? { repondu_at: new Date().toISOString() } : {}); console.log('réponse', r.statut, r.motif_refus ?? ''); return send(res, 200, r)
  }
  send(res, 405, { error: 'méthode' })
}).listen(8787, '0.0.0.0', () => console.log('Pont de démonstration prêt : http://localhost:8787'))
