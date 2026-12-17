// Envoie une proposition de rendez-vous de test à l'app mobile de démo (via le pont local). Usage : node scripts/demo-envoyer.mjs
const r = await fetch('http://localhost:8787/propositions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ dossier_id: 'test-' + Date.now(), technicien_id: 'p-t1', date_rdv: '2026-11-05', heure_debut: '10:30:00', duree_min: 90, adresse: '12 rue Oberkampf, 75011 Paris', commune: 'Paris 11e', prix: 70 }) })
console.log(r.ok ? 'Proposition envoyée au pont : le téléphone doit la recevoir dans ~4 s.' : 'Échec ' + r.status)
