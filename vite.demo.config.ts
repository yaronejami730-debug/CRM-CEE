import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import fs from 'node:fs'
// Démo locale : le vrai CRM (/crm) tourne sur un faux Supabase en mémoire. Aucune base réelle, aucune clé.
const crmDemo = (): Plugin => ({
  name: 'crm-demo-routing',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const p = (req.url ?? '/').split('?')[0]!
      if (p === '/' || p === '/crm' || p.startsWith('/crm/') || p.startsWith('/saisie/')) req.url = '/admin-test/crm-demo.html'
      next()
    })
    // Faux serveur du lien /saisie/<jeton> (code d'accès 3103, faux clients) : rien n'est créé ni envoyé
    const clients = [
      { id: '00000000-0000-4000-8000-000000000001', numero: 'EPB-2026-0412', client_prenom: 'Sophie', client_nom: 'Martin', client_telephone: '06 12 34 56 78', statut: 'Infos client reçues', created_at: '2026-11-22T10:00:00Z' },
      { id: '00000000-0000-4000-8000-000000000002', numero: 'EPB-2026-0409', client_prenom: 'Karim', client_nom: 'Benali', client_telephone: '07 98 76 54 32', statut: 'Nouveau', created_at: '2026-11-21T15:30:00Z' },
      { id: '00000000-0000-4000-8000-000000000003', numero: 'EPB-2026-0398', client_prenom: 'Julie', client_nom: 'Lefèvre', client_telephone: '06 55 44 33 22', statut: 'Planifié', created_at: '2026-11-18T09:12:00Z' },
    ]
    const msgs = [
      { id: 1, moi: true, qui: 'Moi', texte: 'Bonjour, le client préfère être appelé après 18 h.', le: '2026-11-22T10:05:00Z' },
      { id: 2, moi: false, qui: 'Bureau', texte: 'Bien noté, merci ! On le rappelle ce soir.', le: '2026-11-22T10:20:00Z' },
    ]
    server.middlewares.use('/__saisie-mock', (req, res) => {
      let raw = ''
      req.on('data', (c) => { raw += c })
      req.on('end', () => {
        const send = (status: number, body: unknown) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)) }
        if ((req.url ?? '').includes('depot=')) return send(200, { ok: true })   // démo : pièce ajoutée par le bureau, rien n'est gardé
        const b = JSON.parse(raw || '{}') as { action?: string; code?: string; id?: string }
        if (b.action === 'info') return send(200, { ok: true })
        if (b.action === 'login') return b.code === '3103' ? send(200, { session: 'demo', exp: Date.now() + 2 * 3600_000 }) : send(401, { error: 'Code incorrect.' })
        if (b.action === 'liste') return send(200, { dossiers: clients })
        if (b.action === 'fiche') {
          const c = clients.find((x) => x.id === b.id)
          if (!c) return send(404, { error: 'Dossier introuvable.' })
          return send(200, { dossier: { ...c, client_email: 'client@exemple.fr', client_adresse: '12 rue de la Paix, 75002 Paris', elements_endommages: ['Pare-brise', 'Vitre triangulaire avant - [Gauche]'],
            contexte_sinistre: 'Gravillon sur l’autoroute A6.', date_sinistre: '2026-11-20', date_declaration: '2026-11-21', date_intervention: c.statut === 'Planifié' ? '2026-11-26' : null, heure_intervention: '09:00:00',
            plaque: 'AB-123-CD', marque: 'Peugeot', modele: '308', assureur: 'MAIF' },
            lien: 'https://exemple.fr/p/demo-lien-du-client', envoye: c.created_at, canal: 'email+sms', ouvert: c.statut === 'Nouveau' ? null : '2026-11-22T11:00:00Z',
            pieces: c.statut === 'Nouveau' ? [] : [{ ref: 'doc:cg', quoi: 'carte_grise', mime: 'image/jpeg' }, ...(c.statut === 'Planifié' ? [{ ref: 'doc:att', quoi: 'attestation', mime: 'image/jpeg' }] : []),
              { ref: 'photo:1', quoi: 'photo', mime: 'image/jpeg' }, { ref: 'photo:2', quoi: 'photo', mime: 'image/jpeg' }] })
        }
        if (b.action === 'renvoyer') return send(200, { canal: 'email+sms' })
        if (b.action === 'etape') return send(200, { ok: true })
        if (b.action === 'config') return send(200, { canal: '', vapid: '', email: '' })
        if (b.action === 'email') return send(200, { ok: true })
        if (b.action === 'alertes') return send(200, { alertes: [
          { dossier_id: clients[0].id, type: 'piece', texte: 'Le client a envoyé la carte grise.', le: new Date().toISOString(), n: 2, client: 'Sophie Martin' },
          { dossier_id: clients[1].id, type: 'relance', texte: 'Dernière relance automatique : à vous de l’appeler. Il manque : carte grise, photos.', le: new Date(Date.now() - 3600_000).toISOString(), n: 1, client: 'Karim Benali' },
          { dossier_id: clients[2].id, type: 'message', texte: 'Le bureau vous a écrit sur ce dossier.', le: new Date(Date.now() - 7200_000).toISOString(), n: 1, client: 'Julie Lefèvre' }] })
        if (b.action === 'abonner') return send(200, { ok: true })
        if (b.action === 'messages') return send(200, { messages: msgs })
        if (b.action === 'ecrire') { msgs.push({ id: msgs.length + 1, moi: true, qui: 'Moi', texte: String((b as { texte?: string }).texte ?? ''), le: new Date().toISOString() }); return send(200, { ok: true }) }
        if (b.action === 'piece') { res.setHeader('Content-Type', 'image/png'); return res.end(fs.readFileSync(path.resolve(__dirname, 'public/logo-couleur.png'))) }
        if (b.action === 'create') return send(200, { ok: true, numero: 'EPB-2026-DEMO', envoi: 'email+sms' })
        send(400, { error: 'Requête invalide.' })
      })
    })
  },
})
export default defineConfig({
  plugins: [crmDemo(), react()],
  resolve: { alias: [{ find: /^(\.{1,2}\/)+supabase$/, replacement: path.resolve(__dirname, 'admin-test/demo-supabase.ts') }] },
  define: { 'import.meta.env.VITE_SAISIE_URL': JSON.stringify('/__saisie-mock') },
  server: { host: true, port: 5199 },
})
