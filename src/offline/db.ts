import { openDB, type IDBPDatabase } from 'idb'

let p: Promise<IDBPDatabase> | null = null
// outbox : actions en attente d'envoi (photos, signatures/documents, cases cochées). cache : dernières données lues.
// Une ouverture qui échoue n'est pas gardée : le prochain appel réessaie au lieu de rester sur l'échec
export const db = () => (p ??= openDB('express-pb', 1, {
  upgrade(d) { d.createObjectStore('outbox', { keyPath: 'id' }); d.createObjectStore('cache', { keyPath: 'key' }) },
  blocking() { p = null },   // une autre version de l'application demande la main : on libère la base
}).catch((e) => { p = null; throw e }))
