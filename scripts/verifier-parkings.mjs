/*
 * Agent vérificateur — Express Pare Brise
 * Passe chaque parking « à confirmer » à un second agent Claude qui cherche
 * sur le web (site de l'exploitant, Google, pages officielles) si le parking :
 *   1. existe vraiment à cet endroit,
 *   2. est couvert (souterrain ou à étages),
 *   3. est ouvert au public,
 *   4. a une hauteur maximale connue.
 *
 * Usage :  ANTHROPIC_API_KEY=sk-... node verifier-parkings.mjs parkings-couverts-idf.json
 * Résultat : parkings-verifies.json (même liste + champ "verification").
 * Le script reprend là où il s'est arrêté si on le relance.
 */
import fs from 'node:fs';

const fichier = process.argv[2] || 'parkings-couverts-idf.json';
const sortie = 'parkings-verifies.json';
const API_KEY = process.env.ANTHROPIC_API_KEY;
if (!API_KEY) { console.error('Définir ANTHROPIC_API_KEY'); process.exit(1); }

const parkings = JSON.parse(fs.readFileSync(fs.existsSync(sortie) ? sortie : fichier, 'utf8'));
const aVerifier = p => !p.verification && ['osm', 'a_verifier', 'officiel'].includes(p.statut);

async function verifier(p) {
  const consigne = `Tu es un vérificateur. Parking candidat en Île-de-France :
nom « ${p.nom} », commune ${p.commune} (${p.dep}), coordonnées ${p.lat}, ${p.lon}, type annoncé ${p.type}.
Cherche sur le web (site de l'exploitant Indigo, Effia, Q-Park, Saemes, Interparking, Onepark, mairie, centre commercial, Google Maps).
Réponds UNIQUEMENT par un objet JSON, sans texte autour :
{"existe": true|false|null, "couvert": true|false|null, "public": true|false|null,
 "hauteur_max_m": nombre|null, "nom_officiel": "texte"|null, "adresse": "texte"|null,
 "source_url": "url"|null, "confiance": "haute"|"moyenne"|"faible", "remarque": "texte court"}
null = pas trouvé. N'invente rien.`;
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: 'claude-sonnet-5-5', max_tokens: 1500,
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 4 }],
      messages: [{ role: 'user', content: consigne }]
    })
  });
  if (!r.ok) throw new Error('API ' + r.status + ' ' + await r.text());
  const data = await r.json();
  const texte = data.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
  const json = texte.slice(texte.indexOf('{'), texte.lastIndexOf('}') + 1);
  return JSON.parse(json);
}

let n = 0;
for (const p of parkings) {
  if (!aVerifier(p)) continue;
  try {
    const v = await verifier(p);
    p.verification = Object.assign({ date: new Date().toISOString().slice(0, 10) }, v);
    if (v.existe && v.couvert && v.public !== false && v.confiance !== 'faible') p.statut = 'confirme';
    else if (v.existe === false || v.couvert === false || v.public === false) p.statut = 'ko';
    if (v.hauteur_max_m && !p.h) p.h = Math.round(v.hauteur_max_m * 100);
    if (v.source_url) p.src = [...new Set([...(p.src || []), 'Agent vérificateur'])];
    console.log(`${++n}. ${p.nom} → ${p.statut} (${v.confiance})`);
  } catch (e) {
    console.error('Erreur sur', p.nom, e.message);
  }
  fs.writeFileSync(sortie, JSON.stringify(parkings, null, 1));
  await new Promise(r => setTimeout(r, 1500));
}
console.log('Terminé :', n, 'parkings vérifiés →', sortie);
