import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './lib/auth'
import { DocViewerHost } from './lib/docViewer'
import { accueilTableauDeBord, navItems } from './layout/nav'
import type { Perm } from './lib/permissions'
import Login from './Login'
import SyncBar from './offline/SyncBar'
import AppShell from './layout/AppShell'
import DossierList from './dossiers/DossierList'
// 15/12/2026 (latence) : toutes les pages du CRM chargées à la demande (le paquet principal passe de 1,3 Mo à bien moins)
// 11/12/2026 (audit page blanche) : un texte pendant le chargement d'une page, au lieu d'un écran vide (sauf /tech et /calibreur, inchangés)
const RolesAdmin = lazy(() => import('./admin/RolesAdmin'))
const CalibreurHome = lazy(() => import('./calibreur/CalibreurHome'))
const CalibreurDossier = lazy(() => import('./calibreur/CalibreurDossier'))
const Contacts = lazy(() => import('./Contacts'))
const DossierView = lazy(() => import('./dossiers/DossierView'))
const TemplateEditor = lazy(() => import('./checklist/TemplateEditor'))
const Dashboard = lazy(() => import('./dashboard/Dashboard'))
const SecurityPage = lazy(() => import('./admin/SecurityPage'))
const SettingsHub = lazy(() => import('./admin/SettingsHub'))
const UsersAdmin = lazy(() => import('./admin/UsersAdmin'))
const RgpdAdmin = lazy(() => import('./admin/RgpdAdmin'))
const MesInterventions = lazy(() => import('./technicien/MesInterventions'))
const Intervention = lazy(() => import('./technicien/Intervention'))
const ATTENTE = <p className="muted" style={{ textAlign: 'center', marginTop: '30vh' }}>Chargement…</p>
const ReglagesMarge = lazy(() => import('./marge/PageRentabilite'))
const TarifsAdmin = lazy(() => import('./tarifs/TarifsAdmin'))
const ParkingsAdmin = lazy(() => import('./parkings/ParkingsAdmin'))
const CollesAdmin = lazy(() => import('./admin/CollesAdmin'))
// 10/12/2026 (SQL 154) : factures des techniciens (dû, facturé, payé, décompte)
const FacturesTech = lazy(() => import('./technicien/FacturesTech'))
const SettingsEditor = lazy(() => import('./documents/SettingsEditor'))
const PortalPage = lazy(() => import('./portal/PortalPage'))
const ResetPassword = lazy(() => import('./ResetPassword'))
const SuiviPage = lazy(() => import('./portal/SuiviPage'))
const ApporteurPage = lazy(() => import('./apporteur/ApporteurPage'))
const SaisiePage = lazy(() => import('./saisie/SaisiePage'))
const TechPage = lazy(() => import('./tech/TechPage'))
const MesApports = lazy(() => import('./apporteur/MesApports'))
const PrivacyPage = lazy(() => import('./legal/PrivacyPage'))
const FichePublique = lazy(() => import('./calibreur/FichePublique'))
const DisponibiliteCalibrage = lazy(() => import('./tech/DisponibiliteCalibrage'))

// Liste des dossiers selon le rôle : un calibreur voit ses calibrages, un technicien ses interventions
function DossiersHome() {
  const { role } = useAuth()
  return role === 'calibreur' ? <CalibreurHome /> : role === 'technicien' ? <MesInterventions /> : <DossierList />
}
// Accueil : le tableau de bord « Aujourd'hui » pour le bureau qui y a droit, sinon la liste des dossiers
function Home() {
  const { role, can } = useAuth()
  if (accueilTableauDeBord(can, role)) return <Dashboard />
  if (!can('dossiers')) return <FirstAllowed />
  return <DossiersHome />
}
function DossierRoute() {
  const { role, can } = useAuth()
  if (!can('dossiers')) return <Navigate to="/" replace />
  return role === 'calibreur' ? <CalibreurDossier /> : role === 'technicien' ? <Intervention /> : <DossierView />
}
// Premier écran autorisé, ou message clair si aucun droit n'a été configuré
function FirstAllowed() {
  const { role, can } = useAuth()
  const first = navItems(can, role).find((i) => i.to !== '/')
  return first ? <Navigate to={first.to} replace /> : <div className="center">Aucun écran n’est ouvert pour ton rôle. Demande à l’administrateur de configurer tes accès.</div>
}
const Agenda = lazy(() => import('./agenda/Agenda'))
const Stats = lazy(() => import('./stats/Stats'))
// 16/12/2026 (demande du propriétaire) : suivi comptable des avantages remis aux clients (attestations, preuves, export), administrateur seulement
const Cadeaux = lazy(() => import('./cadeaux/PageCadeaux'))
const LeadsCRM = lazy(() => import('./leads/LeadsCRM'))
function AdminOnly({ children }: { children: JSX.Element }) { return useAuth().role === 'admin' ? children : <Navigate to="/" replace /> }
function Need({ perm, children }: { perm: Perm; children: JSX.Element }) { return useAuth().can(perm) ? children : <Navigate to="/" replace /> }
/** 10/12/2026 : écrans d'argent de l'équipe (factures des techniciens) : le bureau seulement, jamais un rôle « technicien » ou « calibreur » */
function Bureau({ children }: { children: JSX.Element }) { const a = useAuth(); return a.can('contacts') && a.role !== 'technicien' && a.role !== 'calibreur' ? children : <Navigate to="/" replace /> }

export default function App() {
  // Lien client (/c/:token) : page publique, sans compte ni connexion
  if (['/confidentialite', '/mentions-legales', '/politique-de-confidentialite'].includes(decodeURIComponent(location.pathname).replace(/\/$/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''))) return <Suspense fallback={ATTENTE}><PrivacyPage /></Suspense>
  // Aperçu de la fiche du calibreur (serveur de développement uniquement, fausses données)
  if (import.meta.env.DEV && location.pathname.replace(/\/$/, '') === '/calibrage/exemple') return <Suspense fallback={ATTENTE}><FichePublique /></Suspense>
  if (location.pathname === '/reset-password') return <Suspense fallback={ATTENTE}><ResetPassword /></Suspense>
  if (location.pathname.startsWith('/suivi/')) return <Suspense fallback={ATTENTE}><SuiviPage /></Suspense>
  if (location.pathname.startsWith('/c/')) return <Suspense fallback={ATTENTE}><PortalPage /></Suspense>
  // Lien d'apporteur d'affaires (/apporteur/:token) : un technicien enregistre un nouveau client, sans compte
  if (location.pathname.startsWith('/apporteur/')) return <Suspense fallback={ATTENTE}><ApporteurPage /></Suspense>
  // Formulaire public de saisie d'un dossier (/saisie/:token) : crée le dossier et envoie le lien du portail au client
  if (location.pathname.startsWith('/saisie/')) return <Suspense fallback={ATTENTE}><SaisiePage /></Suspense>
  // Web app du technicien (/tech/:token) : ses interventions, ses créneaux, ses 3 photos pour l'expert
  // même app pour le calibreur (/calibreur/:token, SQL 95) : ses véhicules à calibrer, « Je la prends », le rapport PDF
  // 09/12/2026 (SQL 149) : boutons « Oui, disponible / Non » de l'e-mail du calibreur (sans l'app) ; seul le bureau confirme
  if (location.pathname === '/disponibilite-calibrage') return <Suspense fallback={ATTENTE}><DisponibiliteCalibrage /></Suspense>
  // 10/12/2026 (audit) : ancien lien déjà renvoyé vers /crm par une ancienne version en cache → remis sur la bonne page
  if (location.pathname === '/crm/disponibilite-calibrage') { location.replace('/disponibilite-calibrage' + location.search); return null }
  if (location.pathname.startsWith('/tech/') || location.pathname.startsWith('/calibreur/')) return <Suspense fallback={ATTENTE}><TechPage /></Suspense>
  // Le CRM vit entièrement sous /crm (connexion, dossiers, tableau de bord…). La racine, /app et les anciens liens
  // (/dossiers/…, /prospection…) y sont renvoyés en conservant le chemin.
  if (location.pathname !== '/crm' && !location.pathname.startsWith('/crm/')) {
    const old = location.pathname.replace(/^\/app(?=\/|$)/, '').replace(/\/$/, '')
    location.replace('/crm' + old + location.search)
    return null
  }
  return (
    <AuthProvider login={<Login />}>
      <SyncBar />
      <DocViewerHost />
      <BrowserRouter basename="/crm">
        <Routes>
          <Route element={<AppShell />}>
          <Route path="/" element={<Home />} />
          <Route path="/dossiers" element={<Need perm="dossiers"><DossiersHome /></Need>} />
          <Route path="/dossiers/:id" element={<DossierRoute />} />
          <Route path="/apports" element={<Need perm="dossiers"><Suspense fallback={ATTENTE}><MesApports /></Suspense></Need>} />
          <Route path="/contacts" element={<Need perm="contacts"><Contacts /></Need>} />
          <Route path="/factures-techniciens" element={<Bureau><Suspense fallback={ATTENTE}><FacturesTech /></Suspense></Bureau>} />
          <Route path="/reglages/checklist" element={<Need perm="modeles"><TemplateEditor /></Need>} />
          <Route path="/reglages/documents" element={<Need perm="modeles"><Suspense fallback={ATTENTE}><SettingsEditor /></Suspense></Need>} />
          <Route path="/tableau-de-bord" element={<Navigate to="/" replace />} />
          <Route path="/agenda" element={<Need perm="tableau_de_bord"><Suspense fallback={ATTENTE}><Agenda /></Suspense></Need>} />
          <Route path="/leads" element={<Need perm="tableau_de_bord"><Suspense fallback={ATTENTE}><LeadsCRM /></Suspense></Need>} />
          <Route path="/stats" element={<AdminOnly><Suspense fallback={ATTENTE}><Stats /></Suspense></AdminOnly>} />
          <Route path="/cadeaux" element={<AdminOnly><Suspense fallback={ATTENTE}><Cadeaux /></Suspense></AdminOnly>} />
          <Route path="/marge" element={<Navigate to="/stats" replace />} />
          <Route path="/reglages" element={<Need perm="reglages"><SettingsHub /></Need>} />
          <Route path="/reglages/securite" element={<SecurityPage />} />
          <Route path="/reglages/utilisateurs" element={<Need perm="utilisateurs"><UsersAdmin /></Need>} />
          <Route path="/reglages/roles" element={<Need perm="utilisateurs"><RolesAdmin /></Need>} />
          <Route path="/reglages/colles" element={<Need perm="modeles"><Suspense fallback={ATTENTE}><CollesAdmin /></Suspense></Need>} />
          <Route path="/reglages/tarifs" element={<Need perm="modeles"><Suspense fallback={ATTENTE}><TarifsAdmin /></Suspense></Need>} />
          <Route path="/reglages/parkings" element={<Need perm="modeles"><Suspense fallback={ATTENTE}><ParkingsAdmin /></Suspense></Need>} />
          <Route path="/reglages/marge" element={<AdminOnly><Suspense fallback={ATTENTE}><ReglagesMarge /></Suspense></AdminOnly>} />
          <Route path="/reglages/rgpd" element={<Need perm="rgpd"><RgpdAdmin /></Need>} />
          <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  )
}
