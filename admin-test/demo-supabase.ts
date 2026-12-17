// DÉMO UNIQUEMENT : faux Supabase en mémoire pour faire tourner le vrai CRM sans base réelle (données fictives, leads simulés en direct).
// Rien n'est écrit en production. Rechargez la page pour revenir à l'état de départ.
import { DEFAULT_ROLES } from '../src/lib/permissions'
import { calculerGrille, paramsGrille, tarifsDe, type Partenaire } from '../src/tarifs/grille'
import sqlParkings from '../supabase/47_parkings_donnees.sql?raw'

type Row = Record<string, any>   // eslint-disable-line @typescript-eslint/no-explicit-any
type Res = { data: any; error: { message: string; code?: string } | null; count?: number | null }   // eslint-disable-line @typescript-eslint/no-explicit-any
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `id-${Math.random().toString(36).slice(2)}-${Date.now()}`)
const MIN = 60_000, H = 3_600_000, J = 86_400_000
const now = Date.now()
const iso = (t: number) => new Date(t).toISOString()
const dateISO = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const jourOuvre = (n: number) => { let d = new Date(now); let k = 0; while (k < n) { d = new Date(d.getTime() + J); if (d.getDay() !== 0 && d.getDay() !== 6) k++ } return d.getTime() }
const pick = <T,>(l: T[]): T => l[Math.floor(Math.random() * l.length)]!

// ---------- Données de départ ----------
const ME = 'demo-admin'
const profiles: Row[] = [
  { id: ME, role: 'admin', role_key: 'admin', nom: 'Démo Admin', contact_id: null, active: true },
  { id: 'p-op', role: 'operateur', role_key: 'operateur', nom: 'Sarah Cohen', contact_id: null, active: true },
  { id: 'p-tel1', role: 'telepro', role_key: 'telepro', nom: 'Julie Martin', contact_id: null, active: true },
  { id: 'p-tel2', role: 'telepro', role_key: 'telepro', nom: 'Samir Haddad', contact_id: null, active: true },
  { id: 'p-t1', role: 'technicien', role_key: 'technicien', nom: 'Karim Benali', contact_id: 'c-tech1', active: true },
  { id: 'p-t2', role: 'technicien', role_key: 'technicien', nom: 'Vitrage Express 92', contact_id: 'c1', active: true },
  { id: 'p-t3', role: 'technicien', role_key: 'technicien', nom: 'DA Auto Vitres', contact_id: 'c2', active: true },
  { id: 'p-astuce', role: 'technicien', role_key: 'technicien', nom: 'Mr Astuce', contact_id: 'c-astuce', active: true },
  { id: 'p-cal', role: 'calibreur', role_key: 'calibreur', nom: 'Atelier Calibrage 95', contact_id: 'c-cal', active: true },
]
const contacts: Row[] = [
  { id: 'c1', nom: 'Benchimol', prenom: 'Noam', entreprise: 'Vitrage Express 92', telephone: '06 12 34 56 78', email: 'contact@vitrage-express92.fr', type: 'Partenaire technicien' },
  { id: 'c2', nom: 'Azoulay', prenom: 'David', entreprise: 'DA Auto Vitres', telephone: '06 98 76 54 32', email: 'david@da-auto-vitres.fr', type: 'Partenaire technicien' },
  { id: 'c-tech1', nom: 'Benali', prenom: 'Karim', entreprise: 'Express Pare-Brise', telephone: '06 11 22 33 44', email: 'noam@expressparebrise.io', type: 'Technicien' },
  { id: 'c-astuce', nom: 'Astuce', prenom: 'Mr', entreprise: null, telephone: '06 00 00 00 00', email: 'Mrastuce@gmail.com', type: 'Partenaire technicien' },
  { id: 'c-cal', nom: 'Lefèvre', prenom: 'Marc', entreprise: 'Atelier Calibrage 95', telephone: '06 55 44 33 22', email: 'atelier95@exemple.fr', type: 'Calibreur' },
  { id: 'c-f1', nom: 'Saint-Gobain', prenom: 'Service', entreprise: 'Saint-Gobain Sekurit', telephone: '01 40 00 00 00', email: 'commandes@sekurit.exemple.fr', type: 'Support / Fournisseur' },
  { id: 'c-a1', nom: 'Rousseau', prenom: 'Élodie', entreprise: 'Garage du Parc', telephone: '01 48 00 11 22', email: 'garage.parc@exemple.fr', type: 'À contacter' },
]
const partenaires_tarif: Row[] = [
  { contact_id: 'c-tech1', raison_sociale: 'Karim Benali', siret: null, adresse_depart: 'Paris 11e', depart_lat: 48.8650, depart_lon: 2.3790, prix_min: 50, prix_max: 90, interventions_min: 1, interventions_max: 4, conso: 7, hauteur_m: 1.9, deps_exclus: [] },
  { contact_id: 'c-astuce', raison_sociale: 'Mr Astuce', siret: null, adresse_depart: 'Paris 19e', depart_lat: 48.8838, depart_lon: 2.3828, prix_min: 50, prix_max: 90, interventions_min: 1, interventions_max: 4, conso: 7, hauteur_m: 1.9, deps_exclus: [] },
  { contact_id: 'c1', raison_sociale: 'Vitrage Express 92', siret: null, adresse_depart: 'Paris 15e', depart_lat: 48.8412, depart_lon: 2.3003, prix_min: 50, prix_max: 90, interventions_min: 1, interventions_max: 3, conso: 9, hauteur_m: 2, deps_exclus: ['77', '95'], grille: null, grille_params: null, grille_calculee_at: null },
  { contact_id: 'c2', raison_sociale: 'DA Auto Vitres', siret: null, adresse_depart: 'Créteil', depart_lat: 48.7904, depart_lon: 2.4556, prix_min: 50, prix_max: 70, interventions_min: 1, interventions_max: 3, conso: 9, hauteur_m: 2, deps_exclus: ['78', '95', '91'], grille: null, grille_params: null, grille_calculee_at: null },
]

// Dossiers fictifs : tous les statuts, plusieurs zones, rendez-vous sur les prochains jours ouvrés
const ZONES: [string, string, number, number][] = [
  ['12 rue Oberkampf, 75011 Paris', 'Paris', 48.8650, 2.3790], ['38 rue de Crimée, 75019 Paris', 'Paris', 48.8864, 2.3833], ['5 place des Fêtes, 75019 Paris', 'Paris', 48.8769, 2.3930],
  ['27 rue de Vaugirard, 75015 Paris', 'Paris', 48.8412, 2.3003], ['14 avenue Gallieni, 93170 Bagnolet', 'Bagnolet', 48.8680, 2.4170], ['8 rue Carnot, 94300 Vincennes', 'Vincennes', 48.8475, 2.4390],
  ['22 rue Jean Jaurès, 92110 Clichy', 'Clichy', 48.9040, 2.3060], ['3 avenue de la République, 94000 Créteil', 'Créteil', 48.7904, 2.4556], ['41 rue de Paris, 95420 Magny-en-Vexin', 'Magny-en-Vexin', 49.1536, 1.7863],
  ['6 Grande Rue, 95420 Genainville', 'Genainville', 49.1150, 1.8667], ['19 rue Nationale, 78000 Versailles', 'Versailles', 48.8049, 2.1204], ['2 rue de la Gare, 77100 Meaux', 'Meaux', 48.9600, 2.8790],
  ['10 avenue du Général Leclerc, 91300 Massy', 'Massy', 48.7300, 2.2700], ['33 rue Victor Hugo, 93100 Montreuil', 'Montreuil', 48.8610, 2.4430], ['7 boulevard Jean Jaurès, 92100 Boulogne-Billancourt', 'Boulogne-Billancourt', 48.8350, 2.2400],
  ['15 rue du Moulin, 78100 Saint-Germain-en-Laye', 'Saint-Germain-en-Laye', 48.8985, 2.0930],
]
const NOMS: [string, string, string, string, string, string][] = [
  ['Martin', 'Camille', 'Renault', 'Clio V', 'AB-123-CD', 'AXA'], ['Bernard', 'Lucas', 'Peugeot', '308', 'EF-456-GH', 'MAIF'], ['Dubois', 'Emma', 'Citroën', 'C3', 'IJ-789-KL', 'Allianz'],
  ['Thomas', 'Hugo', 'Volkswagen', 'Golf 8', 'MN-012-OP', 'MMA'], ['Petit', 'Léa', 'Toyota', 'Yaris', 'QR-345-ST', 'Groupama'], ['Robert', 'Nathan', 'Tesla', 'Model 3', 'UV-678-WX', 'Direct Assurance'],
  ['Richard', 'Sarah', 'Dacia', 'Sandero', 'YZ-901-AB', 'MACIF'], ['Durand', 'Louis', 'BMW', 'Série 1', 'CD-234-EF', 'AXA'], ['Leroy', 'Inès', 'Ford', 'Focus', 'GH-567-IJ', 'Matmut'],
  ['Moreau', 'Yanis', 'Audi', 'A3', 'KL-890-MN', 'Allianz'], ['Simon', 'Chloé', 'Fiat', '500', 'OP-123-QR', 'MAAF'], ['Laurent', 'Jules', 'Mercedes', 'Classe A', 'ST-456-UV', 'AXA'],
  ['Lefebvre', 'Manon', 'Kia', 'Sportage', 'WX-789-YZ', 'GMF'], ['Michel', 'Adam', 'Hyundai', 'i20', 'AB-321-CD', 'Crédit Agricole'], ['Garcia', 'Zoé', 'Opel', 'Corsa', 'EF-654-GH', 'MAIF'], ['Roux', 'Léo', 'Skoda', 'Octavia', 'IJ-987-KL', 'Allianz'],
]
const STAT: string[] = ['Nouveau', 'Nouveau', 'Infos client reçues', 'Infos client reçues', 'Planifié', 'Planifié', 'Planifié', 'Planifié', 'Avant pose', 'Pendant pose', 'Après pose', 'Posé', 'Posé', 'Clos', 'Clos', 'Planifié']
const TECHS = ['p-t1', 'p-t2', 'p-t3', null]
const dossiers: Row[] = NOMS.map((n, i) => {
  const z = ZONES[i]!, st = STAT[i]!, planifie = ['Planifié', 'Avant pose', 'Pendant pose'].includes(st)
  const jour = planifie ? jourOuvre(1 + (i % 4)) : now - (i % 5) * J
  const hr = [9, 11, 14, 16][(i + Math.floor(i / 4)) % 4]!
  const created = now - (20 - i) * 6 * H
  return {
    id: `d${i + 1}`, numero: `D-26-${String(i + 10).padStart(4, '0')}`, statut: st, statut_change_at: iso(created + 2 * H), technicien_id: st === 'Nouveau' ? null : TECHS[i % 4], created_at: iso(created), updated_at: iso(created + 3 * H),
    plaque: n[4], vin: null, marque: n[2], modele: n[3], annee: 2016 + (i % 8), finition: null, equipements: { camera_adas: i % 2 ? 'oui' : 'non', capteur_pluie: 'oui' },
    client_nom: n[0], client_prenom: n[1], client_telephone: `06 ${String(10 + i).padStart(2, '0')} ${String(20 + i)} ${String(30 + i)} ${String(40 + i)}`, client_email: `${n[1].toLowerCase()}.${n[0].toLowerCase()}@exemple.fr`, client_adresse: z[0],
    assureur: n[5], n_contrat: `C-${100000 + i * 137}`, n_sinistre: `S-${55000 + i * 91}`, date_sinistre: dateISO(now - (8 + i) * J), date_declaration: dateISO(now - (6 + i) * J), franchise: [0, 30, 50, 80][i % 4],
    date_intervention: planifie || st === 'Posé' ? dateISO(jour) : null, creneau: planifie ? (hr < 12 ? 'matin' : 'apres-midi') : null, heure_intervention: planifie ? `${String(hr).padStart(2, '0')}:00:00` : null, heure_fin_intervention: null,
    ref_pare_brise: `PB-${2400 + i}`, contexte_sinistre: i % 3 === 0 ? 'Impact de gravillon sur autoroute' : null, rdv_adresse: z[0], rdv_lat: z[2], rdv_lon: z[3], rdv_code_insee: null, rdv_commune: z[1],
    calibrage_requis: i % 2 === 1, calibreur_id: null, calibration_status: null, calibration_note: null, calibration_at: null, calibrage_statut: i % 2 ? 'a_planifier' : 'non_requis',
    sent_to_tech_at: st === 'Nouveau' ? null : iso(created + 4 * H), tech_seen_at: null, tech_done_at: ['Posé', 'Clos'].includes(st) ? iso(created + 30 * H) : null, sent_to_calibreur_at: null,
    montant_pb_pose: 380 + i * 12, montant_vitrage: 250 + i * 9, montant_pose: 90, montant_accessoires: 25, montant_calibrage: i % 2 ? 120 : null, franchise_offerte: i % 5 === 0, total_assureur: 420 + i * 14,
    vitrage: 'pare_brise', circonstance_tags: [], prix_partenaire: null, prix_detail: null, prix_fige_at: null, prix_partner_id: null, meteo_verdict: null, meteo_checked_at: null,
  }
})

const SOURCES: [string, string, string][] = [['landing-page', 'Facebook', 'site'], ['landing-page-c', 'Yaron-Google', 'site'], ['landing-page-f', 'Florence-Google', 'site']]
const VILLES = ['Paris 11e', 'Paris 15e', 'Montreuil', 'Boulogne-Billancourt', 'Versailles', 'Créteil', 'Saint-Denis', 'Meaux', 'Massy', 'Cergy', 'Argenteuil', 'Vincennes']
const PRENOMS = ['Camille', 'Lucas', 'Emma', 'Hugo', 'Léa', 'Nathan', 'Sarah', 'Louis', 'Inès', 'Yanis', 'Chloé', 'Jules', 'Manon', 'Adam']
const FAMILLES = ['Martin', 'Bernard', 'Dubois', 'Thomas', 'Petit', 'Robert', 'Richard', 'Durand', 'Leroy', 'Moreau', 'Simon', 'Laurent', 'Michel']
const VEHICULES = ['Renault Clio', 'Peugeot 308', 'Citroën C3', 'VW Golf', 'Toyota Yaris', 'Tesla Model 3', 'Dacia Sandero', 'BMW Série 1']
const ASSUREURS = ['AXA', 'MAIF', 'Allianz', 'MMA', 'Groupama', 'Direct Assurance', 'MACIF', 'Matmut']
const mkLead = (over: Row = {}): Row => {
  const s = pick(SOURCES), nom = pick(FAMILLES), prenom = pick(PRENOMS), tel = `06${String(Math.floor(10000000 + Math.random() * 89999999))}`
  const t = over.created_at ? new Date(over.created_at).getTime() : Date.now()
  return { id: uid(), kind: 'client', societe: null, contact_nom: nom, contact_prenom: prenom, code_postal: null, siret: null, fonction: null, telephone: tel, phone_norm: '+33' + tel.slice(1), email: `${prenom.toLowerCase()}.${nom.toLowerCase()}@exemple.fr`,
    ville: pick(VILLES), source: s[0], campagne: s[1], ensemble_pub: null, annonce: null, formulaire: null, plateforme: s[2], external_id: null, statut: 'Nouveau', assigned_to: null, next_callback_at: null, last_call_at: null, call_count: 0,
    do_not_contact: false, dnc_reason: null, dnc_at: null, consent_at: iso(t), consent_proof: null, notes: null, locked_by: null, locked_until: null, converted_contact_id: null, dossier_id: null, created_by: null, created_at: iso(t), updated_at: iso(t),
    assureur: pick(ASSUREURS), vehicule: pick(VEHICULES), dommage: pick(['Impact', 'Fissure', 'Pare-brise cassé']), assure_bris_glace: pick(['Oui', 'Oui', 'Je ne sais pas']), plaque: null, stade: 'lead', demande_at: iso(t), ...over }
}
const leads: Row[] = [
  ...[3, 11, 26, 47, 95, 140, 210, 380].map((m) => mkLead({ created_at: iso(now - m * MIN), demande_at: iso(now - m * MIN), stade: 'lead' })),
  ...Array.from({ length: 26 }, (_, i) => mkLead({ stade: 'client', created_at: iso(now - (2 + i) * 5 * H), demande_at: iso(now - (2 + i) * 5 * H), statut: ['Nouveau', 'À rappeler', 'Contacté', 'Intéressé', 'RDV pris', 'Gagné', 'Perdu', 'Injoignable'][i % 8], assigned_to: i % 3 === 0 ? null : i % 3 === 1 ? 'p-tel1' : 'p-tel2', call_count: i % 4, last_call_at: i % 4 ? iso(now - i * H) : null, next_callback_at: i % 8 === 1 ? iso(now + (i + 1) * H) : null })),
]
const lead_calls: Row[] = []
const audit_log: Row[] = dossiers.slice(0, 8).flatMap((d, i) => [
  { id: i * 3 + 1, dossier_id: d.id, user_id: ME, action: 'création', details: {}, created_at: d.created_at, lat: null, lng: null },
  { id: i * 3 + 2, dossier_id: d.id, user_id: 'p-op', action: 'statut', details: { vers: d.statut }, created_at: d.updated_at, lat: null, lng: null, statut_apres: d.statut },
])
const parkings: Row[] = []
const reP = /^\('((?:[^']|'')*)', '((?:[^']|'')*)', '(\d+)', ([\d.]+), ([\d.]+), '((?:[^']|'')*)', (null|\d+), (null|\d+), .*?, '([a-z]+)', (?:null::date|'[^']*'::date)/
sqlParkings.split('\n').forEach((l, i) => { const m = reP.exec(l); if (m) parkings.push({ id: `pk${i}`, nom: m[1]!.replace(/''/g, "'"), commune: m[2]!.replace(/''/g, "'"), dep: m[3], lat: +m[4]!, lon: +m[5]!, type: m[6], hauteur_cm: m[7] === 'null' ? null : +m[7]!, places: m[8] === 'null' ? null : +m[8]!, sources: ['OpenStreetMap'], statut: m[9] }) })

const tables: Record<string, Row[]> = {
  dossier_messages: [{ id: 1, dossier_id: 'd5', author_id: 'p-t1', author_nom: 'Karim Benali', author_role: 'technicien', body: 'Le client m’a dit que le parking est au sous-sol, code 4512.', created_at: new Date(Date.now() - 3600_000).toISOString() }], dossier_messages_lus: [],
  profiles, contacts, partenaires_tarif, dossiers, leads, lead_calls, audit_log, parkings, roles: DEFAULT_ROLES.map((r) => ({ ...r })),
  app_settings: [
    { key: 'tarifs', value: { gazole: 2.32, creneau: 'journee', base: 'temps', simulations: 120, pas: 1, courbe: 'favorable', carburant: 'gazole' } },
    { key: 'meteo', value: { seuilProba: 40, seuilMm: 0.3, tempMin: 5 } },
    { key: 'planning', value: { dureeMin: 60, dureeMaxMin: 105, debutJour: 480, finJour: 1200, margeMin: 15, detourMaxMin: 40, detourBonMin: 15, joursOuvres: [1, 2, 3, 4, 5, 6], delaiMinH: 2, horizonH: 48, maxParJour: 3 } },
  ],
  photos: [], dossier_documents: [], documents: [], checklist_items: [], checklist_templates: [], meteo_checks: [], partner_billing: [], exports: [], dossier_exports: [], client_tokens: [],
}

// ---------- Temps réel simulé ----------
type Ecoute = { table: string; event: string; cb: (p: { new: Row; old: Row; eventType: string }) => void }
const ecoutes: Ecoute[] = []
const emet = (table: string, eventType: 'INSERT' | 'UPDATE' | 'DELETE', row: Row) => ecoutes.filter((e) => e.table === table && (e.event === '*' || e.event === eventType)).forEach((e) => e.cb({ new: row, old: row, eventType }))
let compteurLeads = 0
setTimeout(function arrivee() {
  const l = mkLead({ stade: 'lead' }); leads.unshift(l); compteurLeads++; emet('leads', 'INSERT', l)
  setTimeout(arrivee, 18_000 + Math.random() * 22_000)   // un nouveau lead toutes les 18 à 40 secondes
}, 9_000)

// ---------- Client Supabase factice ----------
const cmp = (a: any, b: any) => (a == null && b == null ? 0 : a == null ? -1 : b == null ? 1 : a < b ? -1 : a > b ? 1 : 0)   // eslint-disable-line @typescript-eslint/no-explicit-any
class Q implements PromiseLike<Res> {
  private op: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select'
  private payload: Row | Row[] = {}
  private f: ((r: Row) => boolean)[] = []
  private ord: { c: string; asc: boolean }[] = []
  private lim = Infinity; private lo = 0
  private one: 'single' | 'maybe' | null = null
  private head = false; private wantCount = false; private returning = false; private conflict = 'id'
  constructor(private t: string) {}
  select(_cols?: string, o?: { count?: string; head?: boolean }) { if (this.op !== 'select') this.returning = true; if (o?.count) this.wantCount = true; if (o?.head) this.head = true; return this }
  order(c: string, o?: { ascending?: boolean }) { this.ord.push({ c, asc: o?.ascending !== false }); return this }
  limit(n: number) { this.lim = n; return this }
  range(a: number, b: number) { this.lo = a; this.lim = b - a + 1; return this }
  eq(c: string, v: any) { this.f.push((r) => r[c] === v); return this }   // eslint-disable-line @typescript-eslint/no-explicit-any
  neq(c: string, v: any) { this.f.push((r) => r[c] !== v); return this }   // eslint-disable-line @typescript-eslint/no-explicit-any
  gt(c: string, v: any) { this.f.push((r) => cmp(r[c], v) > 0); return this }   // eslint-disable-line @typescript-eslint/no-explicit-any
  gte(c: string, v: any) { this.f.push((r) => r[c] != null && cmp(r[c], v) >= 0); return this }   // eslint-disable-line @typescript-eslint/no-explicit-any
  lt(c: string, v: any) { this.f.push((r) => r[c] != null && cmp(r[c], v) < 0); return this }   // eslint-disable-line @typescript-eslint/no-explicit-any
  lte(c: string, v: any) { this.f.push((r) => r[c] != null && cmp(r[c], v) <= 0); return this }   // eslint-disable-line @typescript-eslint/no-explicit-any
  in(c: string, v: any[]) { this.f.push((r) => v.includes(r[c])); return this }   // eslint-disable-line @typescript-eslint/no-explicit-any
  is(c: string, v: any) { this.f.push((r) => (v === null ? r[c] == null : r[c] === v)); return this }   // eslint-disable-line @typescript-eslint/no-explicit-any
  not(c: string, op: string, v: any) { this.f.push((r) => (op === 'is' ? (v === null ? r[c] != null : r[c] !== v) : op === 'eq' ? r[c] !== v : true)); return this }   // eslint-disable-line @typescript-eslint/no-explicit-any
  ilike(c: string, p: string) { const k = p.replace(/%/g, '').toLowerCase(); this.f.push((r) => String(r[c] ?? '').toLowerCase().includes(k)); return this }
  like(c: string, p: string) { return this.ilike(c, p) }
  or() { return this } contains() { return this } overlaps() { return this } textSearch() { return this } match(o: Row) { Object.entries(o).forEach(([c, v]) => this.eq(c, v)); return this }
  filter() { return this }
  single() { this.one = 'single'; return this } maybeSingle() { this.one = 'maybe'; return this }
  insert(o: Row | Row[]) { this.op = 'insert'; this.payload = o; return this }
  update(o: Row) { this.op = 'update'; this.payload = o; return this }
  upsert(o: Row | Row[], opt?: { onConflict?: string }) { this.op = 'upsert'; this.payload = o; this.conflict = (opt?.onConflict ?? 'id').split(',')[0]!; return this }
  delete() { this.op = 'delete'; return this }
  then<A, B>(ok?: ((v: Res) => A | PromiseLike<A>) | null, ko?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return (this.t === 'partenaires_tarif' ? prets : Promise.resolve()).then(() => new Promise<Res>((res) => setTimeout(() => res(this.run()), 40))).then(ok, ko)
  }
  private run(): Res {
    const rows = (tables[this.t] ??= []), hit = (r: Row) => this.f.every((g) => g(r))
    let out: Row[] = []
    const items = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[]
    if (this.op === 'insert' || this.op === 'upsert') {
      for (const it of items) {
        const ex = this.op === 'upsert' ? rows.find((r) => r[this.conflict] != null && r[this.conflict] === it[this.conflict]) : null
        if (ex) { Object.assign(ex, it); out.push(ex); emet(this.t, 'UPDATE', ex); continue }
        const r: Row = { id: uid(), created_at: iso(Date.now()), updated_at: iso(Date.now()), ...it }
        if (this.t === 'dossiers') { r.numero ??= `D-26-${String(rows.length + 10).padStart(4, '0')}`; r.statut ??= 'Nouveau'; r.statut_change_at ??= iso(Date.now()); r.equipements ??= {} }
        if (this.t === 'leads') { r.stade ??= 'client'; r.demande_at ??= r.created_at; r.statut ??= 'Nouveau'; r.call_count ??= 0 }
        rows.unshift(r); out.push(r); emet(this.t, 'INSERT', r)
      }
    } else if (this.op === 'update') { out = rows.filter(hit); out.forEach((r) => { Object.assign(r, this.payload, { updated_at: iso(Date.now()) }); emet(this.t, 'UPDATE', r) }) }
    else if (this.op === 'delete') { out = rows.filter(hit); tables[this.t] = rows.filter((r) => !hit(r)); out.forEach((r) => emet(this.t, 'DELETE', r)) }
    else {
      out = rows.filter(hit)
      for (const o of [...this.ord].reverse()) out = [...out].sort((a, b) => (o.asc ? 1 : -1) * cmp(a[o.c], b[o.c]))
    }
    const total = out.length
    if (this.op === 'select') out = out.slice(this.lo, this.lo + this.lim)
    if (this.op !== 'select' && !this.returning && !this.one) return { data: null, error: null }
    if (this.head) return { data: null, error: null, count: total }
    const data = this.one ? (out[0] ?? null) : out
    if (this.one === 'single' && data === null) return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } }
    return { data, error: null, count: this.wantCount ? total : null }
  }
}

const jsonRpc: Record<string, (a: Row) => any> = {   // eslint-disable-line @typescript-eslint/no-explicit-any
  messages_non_lus: () => { const lu = (d: string) => (tables.dossier_messages_lus!.find((x) => x.dossier_id === d)?.lu_at as string | undefined) ?? ''; const m: Record<string, number> = {}; for (const x of tables.dossier_messages!) if (x.author_id !== ME && (x.created_at as string) > lu(x.dossier_id as string)) m[x.dossier_id as string] = (m[x.dossier_id as string] ?? 0) + 1; return Object.entries(m).map(([dossier_id, n]) => ({ dossier_id, n })) },
  landing_online: () => [{ en_ligne: 3 + (Math.floor(Date.now() / 7000) % 6), mobiles: 2 + (Math.floor(Date.now() / 9000) % 4), ordinateurs: 1 + (Math.floor(Date.now() / 11000) % 3), aujourdhui: 124 + compteurLeads * 3 }],
  landing_stats: () => [{ page: '/landing-page', derniere_heure: 9, aujourdhui: 41, duree_moyenne_s: 74, duree_mediane_s: 38, plus_de_30s: 25, plus_de_2min: 9 }, { page: '/landing-page-c', derniere_heure: 14, aujourdhui: 63, duree_moyenne_s: 96, duree_mediane_s: 51, plus_de_30s: 44, plus_de_2min: 18 }, { page: '/landing-page-f', derniere_heure: 4, aujourdhui: 20, duree_moyenne_s: 58, duree_mediane_s: 29, plus_de_30s: 9, plus_de_2min: 3 }],
  landing_geo: () => [
    { ville: 'Paris', dep: '75', lat: 48.8566, lon: 2.3522, visiteurs: 38, en_ligne: 2 }, { ville: 'Boulogne-Billancourt', dep: '92', lat: 48.8397, lon: 2.2399, visiteurs: 12, en_ligne: 1 },
    { ville: 'Saint-Denis', dep: '93', lat: 48.9362, lon: 2.3574, visiteurs: 17, en_ligne: 0 }, { ville: 'Créteil', dep: '94', lat: 48.7904, lon: 2.4556, visiteurs: 9, en_ligne: 0 },
    { ville: 'Versailles', dep: '78', lat: 48.8014, lon: 2.1301, visiteurs: 14, en_ligne: 1 }, { ville: 'Cergy', dep: '95', lat: 49.0364, lon: 2.0765, visiteurs: 8, en_ligne: 0 },
    { ville: 'Évry-Courcouronnes', dep: '91', lat: 48.6329, lon: 2.4408, visiteurs: 6, en_ligne: 0 }, { ville: 'Meaux', dep: '77', lat: 48.9606, lon: 2.8788, visiteurs: 5, en_ligne: 0 },
    { ville: 'Melun', dep: '77', lat: 48.5396, lon: 2.6606, visiteurs: 4, en_ligne: 0 }, { ville: 'Lille', dep: '59', lat: 50.6292, lon: 3.0573, visiteurs: 2, en_ligne: 0 },
  ],
  landing_online_pages: () => [{ page: '/landing-page', en_ligne: 2, aujourdhui: 41 }, { page: '/landing-page-c', en_ligne: 3, aujourdhui: 63 }, { page: '/landing-page-f', en_ligne: 1, aujourdhui: 20 }],
  lead_to_dossier: (a) => {
    const l = leads.find((x) => x.id === a.p_lead); if (!l) return null
    const id = uid(); const n = dossiers.length + 10
    dossiers.unshift({ ...dossiers[0], id, numero: `D-26-${String(n).padStart(4, '0')}`, statut: 'Nouveau', technicien_id: null, client_nom: l.contact_nom, client_prenom: l.contact_prenom, client_telephone: l.telephone, client_email: l.email, client_adresse: l.ville, assureur: l.assureur, plaque: l.plaque ?? '', marque: null, modele: l.vehicule, date_intervention: null, heure_intervention: null, heure_fin_intervention: null, rdv_lat: null, rdv_lon: null, rdv_adresse: null, rdv_commune: null, created_at: iso(Date.now()), updated_at: iso(Date.now()), statut_change_at: iso(Date.now()) })
    l.dossier_id = id; l.stade = 'client'; return id
  },
  advance_status: (a) => { const d = dossiers.find((x) => x.id === a.p_dossier || x.id === a.p_id); if (d && a.p_to) { d.statut = a.p_to; d.statut_change_at = iso(Date.now()) } return d?.statut ?? null },
  force_status: (a) => { const d = dossiers.find((x) => x.id === a.p_dossier || x.id === a.p_id); if (d && a.p_to) { d.statut = a.p_to; d.statut_change_at = iso(Date.now()) } return d?.statut ?? null },
  claim_next_lead: () => { const l = leads.find((x) => x.stade === 'client' && !x.assigned_to && !x.do_not_contact && x.statut === 'Nouveau') ?? leads.find((x) => x.stade === 'client' && x.statut === 'À rappeler'); if (l) { l.assigned_to = ME; l.locked_by = ME } return l ?? null },
  lock_lead: (a) => leads.find((x) => x.id === a.p_lead) ?? null,
  release_lead: () => null,
  log_call: (a) => { const l = leads.find((x) => x.id === a.p_lead); if (l) { l.call_count = (l.call_count ?? 0) + 1; l.last_call_at = iso(Date.now()); l.statut = a.p_outcome === 'Rappel demandé' ? 'À rappeler' : a.p_outcome === 'RDV pris' ? 'RDV pris' : a.p_outcome === 'Pas intéressé' ? 'Perdu' : l.statut; l.next_callback_at = a.p_callback ?? null; l.locked_by = null } return null },
  partner_recap: () => [],
}
const storageFake = { from: () => ({
  createSignedUrl: async () => ({ data: { signedUrl: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="100%" height="100%" fill="%23dde4ee"/><text x="50%" y="50%" text-anchor="middle" fill="%2356677f" font-family="sans-serif">Photo de démonstration</text></svg>' }, error: null }),
  createSignedUrls: async (p: string[]) => ({ data: p.map((path) => ({ path, signedUrl: '' })), error: null }),
  upload: async () => ({ data: { path: 'demo' }, error: null }), download: async () => ({ data: new Blob(['démo']), error: null }), remove: async () => ({ data: [], error: null }),
  getPublicUrl: () => ({ data: { publicUrl: '' } }), list: async () => ({ data: [], error: null }),
}) }
const session = { access_token: 'demo', refresh_token: 'demo', expires_in: 3600, token_type: 'bearer', user: { id: ME, email: 'demo@expressparebrise.io', user_metadata: {}, app_metadata: {} } }

export const supabase: any = {   // eslint-disable-line @typescript-eslint/no-explicit-any
  from: (t: string) => new Q(t),
  rpc: async (name: string, args: Row = {}) => { await new Promise((r) => setTimeout(r, 30)); const f = jsonRpc[name]; return { data: f ? f(args) : null, error: null } },
  functions: { invoke: async (fn: string, o?: { body?: Record<string, unknown> }) => ({ data: fn === 'send-client-link' ? { ok: true, channel: 'email+sms', link: `http://localhost:5310/c/demo-${String(o?.body?.dossier_id ?? '').slice(0, 8)}${o?.body?.regenerer ? Math.random().toString(36).slice(2, 6) : ''}`, expires_at: new Date(Date.now() + 90 * 86400_000).toISOString() } : { ok: true }, error: null }) },
  storage: storageFake,
  channel: () => {
    const mine: Ecoute[] = []
    const ch: any = { on: (_type: string, f: { event: string; table: string }, cb: Ecoute['cb']) => { const e = { table: f.table, event: f.event, cb }; mine.push(e); ecoutes.push(e); return ch }, subscribe: (cb?: (s: string) => void) => { setTimeout(() => cb?.('SUBSCRIBED'), 50); return ch }, _mine: mine }   // eslint-disable-line @typescript-eslint/no-explicit-any
    return ch
  },
  removeChannel: (ch: any) => { for (const e of ch?._mine ?? []) { const i = ecoutes.indexOf(e); if (i >= 0) ecoutes.splice(i, 1) } },   // eslint-disable-line @typescript-eslint/no-explicit-any
  auth: {
    getSession: async () => ({ data: { session }, error: null }),
    getUser: async () => ({ data: { user: session.user }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => { location.href = '/crm' ; return { error: null } },
    signInWithPassword: async () => ({ data: { session }, error: null }),
    updateUser: async () => ({ data: { user: session.user }, error: null }), refreshSession: async () => ({ data: { session }, error: null }), verifyOtp: async () => ({ data: { session }, error: null }),
    mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null }), listFactors: async () => ({ data: { totp: [], all: [] }, error: null }), enroll: async () => ({ data: null, error: { message: 'Désactivé en démonstration' } }), challenge: async () => ({ data: null, error: { message: 'Désactivé en démonstration' } }), verify: async () => ({ data: null, error: { message: 'Désactivé en démonstration' } }), unenroll: async () => ({ data: null, error: null }) },
  },
}

// Démo : les grilles de prix des deux partenaires sont calculées au démarrage, pour que les tarifs s'affichent partout sans clic.
// Toute lecture de `partenaires_tarif` attend la fin de ce calcul (quelques secondes, une seule fois).
const prets: Promise<void> = (async () => {
  try {
    const communes = await (await fetch('/data/communes-idf.json')).json()
    const t = tables.app_settings!.find((r) => r.key === 'tarifs')!
    const reg = { ...tarifsDe(t.value), simulations: 60 }
    t.value = { ...(t.value as object), simulations: 60 }
    for (const p of tables.partenaires_tarif!) {
      const { grille } = await calculerGrille(p as unknown as Partenaire, reg, communes)
      Object.assign(p, { grille, grille_params: paramsGrille(p as unknown as Partenaire, reg), grille_calculee_at: iso(Date.now()) })
    }
  } catch { /* démo : sans grille, les tarifs affichent « à calculer » */ }
})()


// ---------- Pont local avec l'app mobile de démo (propositions de rendez-vous) ----------
const PONT = 'http://localhost:8787'
const ecrirePont = (verbe: 'POST' | 'PATCH', id: string | null, corps: Row) => { void fetch(`${PONT}/propositions${id ? `/${id}` : ''}`, { method: verbe, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) }).catch(() => undefined) }
const origRun = (Q.prototype as any).run   // eslint-disable-line @typescript-eslint/no-explicit-any
;(Q.prototype as any).run = function (this: any) {   // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = origRun.call(this)
  if (this.t === 'rdv_propositions' && this.op !== 'select') {
    const lignes: Row[] = Array.isArray(res.data) ? res.data : res.data ? [res.data] : []
    if (this.op === 'insert') for (const r of (tables.rdv_propositions ?? []).slice(0, 1)) ecrirePont('POST', null, { ...r, dossier_demo: tables.dossiers?.find((d) => d.id === r.dossier_id) ?? null })
    if (this.op === 'update') for (const r of tables.rdv_propositions ?? []) if (lignes.length === 0 || lignes.some((l) => l.id === r.id) || this.f.every((g: (r: Row) => boolean) => g(r))) ecrirePont('PATCH', r.id, { statut: r.statut })
  }
  return res
}
// Relit les réponses de l'app toutes les 3 s : un rendez-vous accepté affecte le dossier comme la vraie fonction rdv_repondre
setInterval(async () => {
  try {
    const l = (await (await fetch(`${PONT}/propositions`)).json()) as Row[]
    const T = (tables.rdv_propositions ??= [])
    for (const p of l) {
      const ex = T.find((x) => x.id === p.id)
      if (!ex) { T.unshift({ ...p }); continue }
      if (ex.statut !== p.statut) {
        Object.assign(ex, p)
        emet('rdv_propositions', 'UPDATE', ex)
        if (p.statut === 'accepte') { const d = tables.dossiers?.find((x) => x.id === p.dossier_id); if (d) { Object.assign(d, { technicien_id: p.technicien_id, date_intervention: p.date_rdv, heure_intervention: p.heure_debut, sent_to_tech_at: iso(Date.now()) }); emet('dossiers', 'UPDATE', d) } }
      }
    }
  } catch { /* pont éteint : la démo continue seule */ }
}, 3000)
