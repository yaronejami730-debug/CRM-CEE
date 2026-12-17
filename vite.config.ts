/// <reference types="vitest/config" />
import path from 'node:path'
import fs from 'node:fs'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Plus aucune landing (supprimées le 21/11/2026). 10/12/2026 : le propriétaire a demandé d'enlever les redirections vers remplacement-parebrise-paris.fr ;
// « / » (et les anciennes adresses /landing-page…, /merci…) ouvrent maintenant l'application, qui renvoie vers la connexion du CRM (/crm).
// Restent statiques les pages légales ; l'application est la coquille app.html (/crm, /c/…, /suivi/…). Même routage en développement.
const LANDING = /^\/(mentions-legales|politique-de-confidentialit[eé])\/?$/
const landingRouting = (): Plugin => ({
  name: 'landing-routing',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const path = decodeURIComponent((req.url ?? '/').split('?')[0])
      if (LANDING.test(path)) req.url = encodeURI(path.replace(/\/?$/, '/index.html'))
      else if (!/^\/(src|node_modules|public|_vercel|__saisie)\b/.test(path) && !path.startsWith('/@') && !/\.[a-z0-9]+$/i.test(path)) req.url = '/app.html'
      next()
    })
  },
})

// saisie.html garde SON manifeste (celui du lien) : on retire celui du CRM que le plugin PWA ajoute à toutes les pages
const manifesteSaisie = (): Plugin => ({
  name: 'manifeste-saisie',
  apply: 'build',
  closeBundle() {
    for (const nom of ['saisie.html', 'tech.html']) {
      const f = path.resolve(__dirname, 'dist', nom)
      if (fs.existsSync(f)) fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/<link rel="manifest" href="\/manifest\.webmanifest"[^>]*>/g, ''))
    }
  },
})

// 16/12/2026 : identifiant de la version construite, gravé dans le code (__BUILD_ID__) ET écrit dans /version.json. La page compare les deux
// à l'ouverture (src/lib/version.ts) : s'ils diffèrent, elle est périmée et se recharge. /version.json n'est jamais mis en cache
// (hors globPatterns du service worker, no-store dans vercel.json).
const BUILD_ID = String(Date.now())
const versionJson = (): Plugin => ({
  name: 'version-json',
  apply: 'build',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ v: BUILD_ID }) }) },
})

// Développement : l'app de saisie passe par /__saisie (relais local vers la fonction saisie-dossier, sans en-tête Origin) pour s'ouvrir en localhost
// sans toucher à la protection d'origine de la production. Le lien secret et le code restent exigés par la fonction.
const SUPA = loadEnv('development', process.cwd(), '').VITE_SUPABASE_URL ?? ''

export default defineConfig({
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  server: { proxy: SUPA ? { '/__saisie': { target: SUPA, changeOrigin: true, rewrite: (p) => p.replace(/^\/__saisie/, '/functions/v1/saisie-dossier'),
    configure: (proxy) => { proxy.on('proxyReq', (r) => { r.removeHeader('origin'); r.removeHeader('referer') }) } } } : {} },
  build: { rollupOptions: { input: { app: 'app.html', saisie: 'saisie.html', tech: 'tech.html' } } },
  // les copies de travail des agents (.claude/worktrees) ne sont pas rejouées par les tests
  test: { exclude: ['**/node_modules/**', '**/dist/**', '.claude/**'] },
  plugins: [
    landingRouting(),
    react(),
    manifesteSaisie(),
    versionJson(),
    VitePWA({
      // 'prompt' : la nouvelle version attend que l'utilisateur clique « Mettre à jour » (voir main.tsx), au lieu de recharger tous les onglets
      registerType: 'prompt',
      includeAssets: ['eh2-logo-carre.png', 'eh2-logo-blanc.png'],
      manifest: {
        name: 'Eco Habitat',
        short_name: 'Eco Habitat',
        lang: 'fr',
        start_url: '/crm',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#F7F9F5',
        // 11/12/2026 : même couleur que <meta name="theme-color"> d'app.html (avant : orange ici, beige dans la page → barre et écran de lancement différents)
        theme_color: '#F7F9F5',
        icons: [
          { src: '/eh2-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
          { src: '/eh2-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        // app shell + chunks (dont pdf-lib) disponibles hors ligne ; l'API Supabase n'est jamais mise en cache par le SW
        globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
        // 10/12/2026 (audit) : plus de skipWaiting / clientsClaim (26/11/2026). Ils rendaient le mode « prompt » inopérant : jamais de bandeau
        // « Mettre à jour », jamais de mise à jour auto de /saisie, et l'ancien précache effacé sous les onglets ouverts → au premier écran
        // chargé à la demande, morceau introuvable puis rechargement surprise en pleine saisie. Maintenant la nouvelle version attend :
        // bandeau « Mettre à jour » (main.tsx), /saisie se met à jour seule en arrière-plan, et les anciens morceaux restent servis d'ici là.
        cleanupOutdatedCaches: true,
        // app.html n'est PAS précaché sous ce nom : Vercel (cleanUrls) redirige /app.html vers /app, et Safari refuse une page redirigée servie par
        // le service worker (« Response served by service worker has redirections ») dès que le cache est vide (Safari le vide après 7 jours sans visite).
        // La coquille est donc précachée et servie sous /app, qui répond directement en 200.
        additionalManifestEntries: [{ url: '/app', revision: String(Date.now()) }],
        globIgnores: ['app.html', 'saisie.html', 'tech.html', 'mentions-legales/**', 'politique-de-confidentialit*/**'],
        navigateFallback: '/app',
        // Pages publiques (lien client, suivi, mot de passe) : toujours depuis le réseau, jamais une ancienne version en cache.
        // 10/12/2026 : « / », /landing-page… et /merci… ne sont plus exclus (plus de redirection vers remplacement-parebrise-paris.fr) :
        // ils reçoivent la coquille /app comme le reste, qui renvoie vers /crm, y compris hors ligne.
        // 10/12/2026 (audit) : /disponibilite-calibrage (boutons de l'e-mail du calibreur) et /apporteur/ aussi : servis par une ancienne coquille
        // en cache, le calibreur tombait sur la connexion du CRM et sa réponse n'était jamais enregistrée.
        navigateFallbackDenylist: [/^\/guide/, /^\/docs\//, /^\/confidentialite/, /^\/mentions-legales/, /^\/politique-de-confidentialit/, /^\/c\//, /^\/suivi\//, /^\/saisie\//, /^\/tech\//, /^\/calibreur\//, /^\/reset-password/, /^\/disponibilite-calibrage/, /^\/apporteur\//],
        // 10/12/2026 (audit, exigence « l'app doit marcher sans réseau ») : apps installées du technicien, du calibreur et de la saisie.
        // Le réseau d'abord (jamais une ancienne version quand on est en ligne) ; sans réseau (parking, zone blanche), la dernière page
        // ouverte est servie depuis le cache au lieu de « Safari ne peut pas ouvrir la page ». Pages HTML seulement, jamais d'API.
        runtimeCaching: [{
          urlPattern: ({ request, url }) => request.mode === 'navigate' && /^\/(tech|calibreur|saisie)\//.test(url.pathname),
          handler: 'NetworkFirst',
          // 11/12/2026 (audit B3) : ignoreSearch : une notification « …/?v=leads » ouvre la page en cache hors ligne au lieu d'une erreur
          options: { cacheName: 'apps-terrain', networkTimeoutSeconds: 8, expiration: { maxEntries: 10 }, cacheableResponse: { statuses: [200] }, matchOptions: { ignoreSearch: true } },
        }],
        // notifications Web Push de la web app du lien /saisie (public/push-sw.js)
        importScripts: ['/push-sw.js'],
        maximumFileSizeToCacheInBytes: 3_000_000,
        // aucune mise en cache d'API ni de ressource externe : l'application ne contacte que son propre domaine et Supabase
      },
    }),
  ],
})
