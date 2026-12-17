// CRM complet en démonstration : le vrai code de l'application, branché sur le faux Supabase (admin-test/demo-supabase.ts).
import { createRoot } from 'react-dom/client'
import App from '../src/App'
import '../src/fonts.css'
import '../src/theme.css'
createRoot(document.getElementById('root')!).render(<App />)
