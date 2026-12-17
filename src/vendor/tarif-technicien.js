/*
 * Tarif technicien par commune — moteur de simulation Monte-Carlo
 * Express Pare Brise — utilisable tel quel dans le CRM (navigateur ou Node.js).
 *
 * Pour chaque commune C, on simule N journées du technicien :
 *   - départ de son point de départ (ou d'un point tiré au hasard si inconnu),
 *   - entre jMin et jMax interventions, les autres adresses du jour tirées au
 *     hasard selon la population, meilleur ordre de tournée, retour au départ.
 *   Détour(C) = tournée AVEC C − tournée SANS C, mesuré en km, en minutes sans
 *   trafic, en minutes avec embouteillages et en litres de carburant.
 *
 * Embouteillages (estimation, pas de trafic en temps réel) : chaque trajet est
 * découpé en tronçons ; la vitesse de chaque tronçon dépend de sa distance au
 * centre de Paris (plus c'est dense, plus c'est lent) et du créneau horaire.
 *   créneau "pointe" = 100 % heure de pointe, "journee" = 40 %, "creuse" = 10 %.
 *
 * Carburant : km × conso/100, majoré quand on roule dans les bouchons
 *   (+30 % × (temps bouchons / temps fluide − 1)).
 *
 * Prix(C) = prixMin + (prixMax − prixMin) × (B(C) − Bmin) / (Bmax − Bmin)
 *   où B = la base choisie : "temps" (minutes avec trafic, par défaut) ou "km".
 */
(function (global) {
  const LAT0 = 48.75, LON0 = 2.35, K = Math.cos(LAT0 * Math.PI / 180);
  function kmFromGps(lat, lon) { return { x: (lon - LON0) * 111.32 * K, y: (lat - LAT0) * 110.57 }; }
  const CENTRE = kmFromGps(48.8534, 2.3488); // Notre-Dame

  // Vitesses moyennes (km/h) selon la distance au centre de Paris
  //            rayon km, fluide, heure de pointe
  const VITESSES = [[0, 24, 14], [4, 29, 16], [9, 45, 24], [18, 60, 35], [30, 72, 52], [45, 85, 66], [70, 90, 76]];
  const PART_POINTE = { pointe: 1, journee: 0.4, creuse: 0.1 };
  function vitesse(r) {
    for (let i = 1; i < VITESSES.length; i++) {
      if (r <= VITESSES[i][0]) {
        const [r0, f0, p0] = VITESSES[i - 1], [r1, f1, p1] = VITESSES[i], t = (r - r0) / (r1 - r0);
        return [f0 + (f1 - f0) * t, p0 + (p1 - p0) * t];
      }
    }
    const v = VITESSES[VITESSES.length - 1]; return [v[1], v[2]];
  }

  // Un trajet A → B : km de route, minutes fluide, minutes heure de pointe
  function trajet(ax, ay, bx, by, coefRoute = 1.3) {
    const d = Math.hypot(bx - ax, by - ay), km = d * coefRoute, n = d < 3 ? 1 : d < 20 ? 3 : 6;
    let tf = 0, tp = 0;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
      const [vf, vp] = vitesse(Math.hypot(x - CENTRE.x, y - CENTRE.y));
      tf += (km / n) / vf * 60; tp += (km / n) / vp * 60;
    }
    return [km, tf, tp];
  }

  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const PERMS = {};
  function perms(m) {
    if (PERMS[m]) return PERMS[m];
    const out = [], a = [...Array(m).keys()];
    (function p(k) { if (k === m) { out.push(a.slice()); return; } for (let i = k; i < m; i++) { [a[k], a[i]] = [a[i], a[k]]; p(k + 1); [a[k], a[i]] = [a[i], a[k]]; } })(0);
    return (PERMS[m] = out);
  }

  // Meilleure tournée départ → points → départ, puis km / minutes fluide / minutes pointe
  function tournee(dx, dy, xs, ys, m, coefRoute) {
    if (m === 0) return [0, 0, 0];
    let best = Infinity, ordre = null;
    for (const p of perms(m)) {
      let L = Math.hypot(dx - xs[p[0]], dy - ys[p[0]]);
      for (let i = 1; i < m; i++) L += Math.hypot(xs[p[i - 1]] - xs[p[i]], ys[p[i - 1]] - ys[p[i]]);
      L += Math.hypot(xs[p[m - 1]] - dx, ys[p[m - 1]] - dy);
      if (L < best) { best = L; ordre = p; }
    }
    let km = 0, tf = 0, tp = 0, px = dx, py = dy;
    for (let i = 0; i <= m; i++) {
      const nx = i < m ? xs[ordre[i]] : dx, ny = i < m ? ys[ordre[i]] : dy;
      const t = trajet(px, py, nx, ny, coefRoute); km += t[0]; tf += t[1]; tp += t[2]; px = nx; py = ny;
    }
    return [km, tf, tp];
  }

  const carburant = (km, tFluide, tTrafic, conso) =>
    km * conso / 100 * (1 + 0.3 * Math.max(0, (tFluide > 0 ? tTrafic / tFluide : 1) - 1));

  /*
   * communes : [{x, y, pop}] en km
   * opts : { depart: {x, y} | null, N, jMin, jMax, coefRoute, creneau: "pointe"|"journee"|"creuse",
   *          base: "temps"|"km", conso (L/100 km), prixCarburant (€/L),
   *          prixMin, prixMax, pas, seed, onProgress(fraction) }
   * Retourne { km, minFluide, minTrafic, litres, essence, prix, bMin, bMax, simulations } (tableaux par commune)
   */
  async function calculerTarifs(communes, opts) {
    const o = Object.assign({ depart: null, N: 1000, jMin: 1, jMax: 3, coefRoute: 1.3, creneau: 'journee', base: 'temps',
      conso: 9, prixCarburant: 1.75, prixMin: 70, prixMax: 85, pas: 1, seed: 42 }, opts);
    const w = PART_POINTE[o.creneau] ?? 0.4;
    const n = communes.length, X = new Float64Array(n), Y = new Float64Array(n), cum = new Float64Array(n);
    let s = 0;
    communes.forEach((c, i) => { X[i] = c.x; Y[i] = c.y; s += Math.max(c.pop || 0, 50); cum[i] = s; });
    const r = rng(o.seed);
    const pick = () => { const t = r() * s; let lo = 0, hi = n - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < t) lo = m + 1; else hi = m; } return lo; };
    const KM = new Float64Array(n), TF = new Float64Array(n), TT = new Float64Array(n), L = new Float64Array(n);
    const xs = new Float64Array(8), ys = new Float64Array(8), chunk = 20;
    for (let i0 = 0; i0 < n; i0 += chunk) {
      for (let i = i0; i < Math.min(n, i0 + chunk); i++) {
        let sk = 0, sf = 0, st = 0, sl = 0;
        for (let k = 0; k < o.N; k++) {
          let dx, dy;
          if (o.depart) { dx = o.depart.x; dy = o.depart.y; } else { const d = pick(); dx = X[d]; dy = Y[d]; }
          const jobs = o.jMin + Math.floor(r() * (o.jMax - o.jMin + 1));
          for (let j = 0; j < jobs - 1; j++) { const q = pick(); xs[j] = X[q]; ys[j] = Y[q]; }
          const a = tournee(dx, dy, xs, ys, jobs - 1, o.coefRoute);
          xs[jobs - 1] = X[i]; ys[jobs - 1] = Y[i];
          const b = tournee(dx, dy, xs, ys, jobs, o.coefRoute);
          const km = b[0] - a[0], tf = b[1] - a[1], tt = (b[1] + w * (b[2] - b[1])) - (a[1] + w * (a[2] - a[1]));
          sk += km; sf += tf; st += tt; sl += carburant(km, tf, tt, o.conso);
        }
        KM[i] = sk / o.N; TF[i] = sf / o.N; TT[i] = st / o.N; L[i] = sl / o.N;
      }
      if (o.onProgress) o.onProgress(Math.min(1, (i0 + chunk) / n));
      await new Promise(res => setTimeout(res, 0));
    }
    const B = o.base === 'km' ? KM : TT;
    let bMin = Infinity, bMax = -Infinity;
    B.forEach(v => { if (v < bMin) bMin = v; if (v > bMax) bMax = v; });
    const prix = Array.from(B, v => {
      const p = o.prixMin + (o.prixMax - o.prixMin) * (bMax > bMin ? (v - bMin) / (bMax - bMin) : 0);
      return Math.min(o.prixMax, Math.max(o.prixMin, Math.round(p / o.pas) * o.pas));
    });
    return { km: Array.from(KM), minFluide: Array.from(TF), minTrafic: Array.from(TT), litres: Array.from(L),
      essence: Array.from(L, l => l * o.prixCarburant), prix, bMin, bMax, base: o.base, simulations: n * o.N };
  }

  // Trajet direct entre deux adresses GPS (utile dans le CRM pour une adresse précise)
  function estimerTrajet(latA, lonA, latB, lonB, opts = {}) {
    const o = Object.assign({ coefRoute: 1.3, creneau: 'journee', conso: 9, prixCarburant: 1.75 }, opts);
    const a = kmFromGps(latA, lonA), b = kmFromGps(latB, lonB), w = PART_POINTE[o.creneau] ?? 0.4;
    const [km, tf, tp] = trajet(a.x, a.y, b.x, b.y, o.coefRoute), tt = tf + w * (tp - tf);
    const litres = carburant(km, tf, tt, o.conso);
    return { km, minFluide: tf, minTrafic: tt, litres, essence: litres * o.prixCarburant };
  }

  const api = { calculerTarifs, estimerTrajet, kmFromGps, trajet, VITESSES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else global.TarifTechnicien = api;
})(typeof window !== 'undefined' ? window : globalThis);
