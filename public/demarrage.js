// Filet de secours du démarrage (11/12/2026, audit « page blanche » sur Chrome) : fichier externe, sans nom haché, indépendant du JS principal.
// Si l'application ne s'est pas lancée au bout de 12 s (ancienne page servie par le service worker, fichier JS supprimé après un
// déploiement…), on affiche un message et un bouton « Réparer » : vidage du Cache Storage (les pages et le code sont alors relus sur le réseau),
// activation de la nouvelle version en attente, puis rechargement. On ne désinscrit PAS le service worker (ça couperait les notifications)
// et on ne vide JAMAIS IndexedDB ni localStorage (file d'envoi des photos, session).
(function () {
  setTimeout(function () {
    if (window.__appDemarree) return
    var root = document.getElementById('root')
    if (!root) return
    root.innerHTML = '<div style="font:16px system-ui,-apple-system,sans-serif;max-width:420px;margin:22vh auto 0;padding:0 20px;text-align:center;color:#17171A">'
      + '<p style="font-weight:700;font-size:18px;margin:0 0 8px">L’application ne s’est pas chargée</p>'
      + '<p style="color:#5E5955;margin:0 0 20px">Une ancienne version est probablement restée en mémoire. Appuyez sur « Réparer » : rien de ce que vous avez saisi n’est perdu.</p>'
      + '<button id="reparer" style="font:inherit;font-weight:700;background:#4E8A2A;color:#fff;border:0;border-radius:10px;padding:12px 26px;cursor:pointer">Réparer</button></div>'
    document.getElementById('reparer').onclick = function () {
      this.disabled = true; this.textContent = 'Réparation…'
      var etapes = []
      try { if (navigator.serviceWorker) etapes.push(navigator.serviceWorker.getRegistrations().then(function (rs) { rs.forEach(function (r) { if (r.waiting) r.waiting.postMessage({ type: 'SKIP_WAITING' }); r.update().catch(function () {}) }) })) } catch (e) { /* rien */ }
      try { if (window.caches) etapes.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k) })) })) } catch (e) { /* rien */ }
      Promise.all(etapes).catch(function () {}).then(function () { setTimeout(function () { location.reload() }, 800) })
    }
  }, 12000)
})()
