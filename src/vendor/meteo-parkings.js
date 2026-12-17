/*
 * Express Pare Brise — fonctionnalité 2 : météo + parkings couverts
 * À brancher dans le CRM (navigateur ou Node.js 18+, fetch natif).
 *
 * 1. geocoderAdresse("12 rue X 77100 Meaux")  → { lat, lon, label }
 *    (Géoplateforme IGN / Base Adresse Nationale, gratuit, sans clé)
 * 2. meteoFavorable(lat, lon, "2026-11-03", 9, 12) → { favorable, probaMax, pluieMm, heures }
 *    (Open-Meteo, gratuit, sans clé)
 * 3. parkingsProches(lat, lon, PARKINGS, 5) → les 5 parkings couverts les plus proches
 *
 * Règle « temps favorable » (modifiable) : sur le créneau d'intervention,
 * probabilité de pluie max < 40 % ET cumul de pluie < 0,3 mm.
 */
(function (global) {
  async function geocoderAdresse(adresse) {
    const url = 'https://data.geopf.fr/geocodage/search?limit=1&q=' + encodeURIComponent(adresse);
    const r = await fetch(url);
    if (!r.ok) throw new Error('Géocodage indisponible (' + r.status + ')');
    const f = (await r.json()).features?.[0];
    if (!f) return null;
    const [lon, lat] = f.geometry.coordinates;
    return { lat, lon, label: f.properties.label, codePostal: f.properties.postcode, commune: f.properties.city, codeInsee: f.properties.citycode, score: f.properties.score };
  }

  async function meteoFavorable(lat, lon, date, heureDebut = 8, heureFin = 18, opts = {}) {
    const o = Object.assign({ seuilProba: 40, seuilMm: 0.3 }, opts);
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon +
      '&hourly=precipitation_probability,precipitation&timezone=Europe%2FParis&start_date=' + date + '&end_date=' + date;
    const r = await fetch(url);
    if (!r.ok) throw new Error('Météo indisponible (' + r.status + ')');
    const h = (await r.json()).hourly;
    const heures = h.time.map((t, i) => ({ heure: Number(t.slice(11, 13)), proba: h.precipitation_probability[i] ?? 0, mm: h.precipitation[i] ?? 0 }))
      .filter(x => x.heure >= heureDebut && x.heure < heureFin);
    const probaMax = Math.max(0, ...heures.map(x => x.proba));
    const pluieMm = heures.reduce((s, x) => s + x.mm, 0);
    return { favorable: probaMax < o.seuilProba && pluieMm < o.seuilMm, probaMax, pluieMm: Math.round(pluieMm * 10) / 10, heures };
  }

  function distanceKm(lat1, lon1, lat2, lon2) {
    const R = 6371, rad = Math.PI / 180, dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  // PARKINGS : [{ nom, commune, dep, lat, lon, type }] (fichier parkings-couverts-idf.json)
  function parkingsProches(lat, lon, PARKINGS, n = 5, coefRoute = 1.3) {
    return PARKINGS.map(p => {
      const km = distanceKm(lat, lon, p.lat, p.lon) * coefRoute;
      return Object.assign({}, p, { km: Math.round(km * 10) / 10,
        itineraire: 'https://www.google.com/maps/dir/?api=1&origin=' + lat + ',' + lon + '&destination=' + p.lat + ',' + p.lon });
    }).sort((a, b) => a.km - b.km).slice(0, n);
  }

  // Tout en un : ce que le CRM affiche quand on saisit l'adresse du client
  async function verifierIntervention(adresse, date, heureDebut, heureFin, PARKINGS) {
    const lieu = await geocoderAdresse(adresse);
    if (!lieu) return { erreur: 'Adresse introuvable' };
    const meteo = await meteoFavorable(lieu.lat, lieu.lon, date, heureDebut, heureFin);
    return { lieu, meteo, parkings: meteo.favorable ? [] : parkingsProches(lieu.lat, lieu.lon, PARKINGS, 5) };
  }

  const api = { geocoderAdresse, meteoFavorable, parkingsProches, verifierIntervention, distanceKm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else global.MeteoParkings = api;
})(typeof window !== 'undefined' ? window : globalThis);
