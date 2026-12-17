// Aperçu LOCAL des mails et SMS (rien n'est envoyé) : npx vite --config vite.apercu-mails.config.ts → http://localhost:5300
// Les textes viennent directement du code des fonctions (supabase/functions/**/lib.ts) : toute modification s'affiche en direct.
import { defineConfig } from 'vite'
export default defineConfig({ root: 'apercu-mails', publicDir: '../public', server: { port: 5300, strictPort: true, fs: { allow: ['..'] } } })
