// Dev uniquement : faux client Supabase en mémoire (profiles, roles, contacts) + faux admin-users. Aucune base réelle.
import { DEFAULT_ROLES } from '../src/lib/permissions'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {
  roles: DEFAULT_ROLES.map((r) => ({ ...r })),
  profiles: [
    { id: 'x', role: 'admin', role_key: 'admin', nom: 'Compte test', contact_id: null, active: true },
    { id: 'p2', role: 'operateur', role_key: 'operateur', nom: 'Sarah Cohen', contact_id: null, active: true },
    { id: 'p3', role: 'technicien', role_key: 'technicien', nom: 'Noam Benchimol', contact_id: 'c1', active: true },
    { id: 'p4', role: 'telepro', role_key: 'telepro', nom: 'Inscription à valider', contact_id: null, active: false },
  ],
  contacts: [{ id: 'c1', nom: 'Benchimol', prenom: 'Noam', type: 'Technicien' }, { id: 'c2', nom: 'Azoulay', prenom: 'David', type: 'Calibreur' }],
}
const listeners = new Set<() => void>()

class Q implements PromiseLike<{ data: unknown; error: { message: string } | null }> {
  private op: 'select' | 'insert' | 'update' | 'delete' = 'select'
  private payload: Row = {}
  private f: ((r: Row) => boolean)[] = []
  private single = false
  constructor(private t: string) {}
  select() { return this }
  order() { return this }
  in(c: string, v: unknown[]) { this.f.push((r) => v.includes(r[c])); return this }
  eq(c: string, v: unknown) { this.f.push((r) => r[c] === v); return this }
  maybeSingle() { this.single = true; return this }
  insert(o: Row) { this.op = 'insert'; this.payload = o; return this }
  update(o: Row) { this.op = 'update'; this.payload = o; return this }
  delete() { this.op = 'delete'; return this }
  then<A, B>(ok?: ((v: { data: unknown; error: { message: string } | null }) => A | PromiseLike<A>) | null, ko?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return new Promise<{ data: unknown; error: { message: string } | null }>((res) => setTimeout(() => {
      const rows = (tables[this.t] ??= []), hit = (r: Row) => this.f.every((g) => g(r))
      if (this.op === 'insert') { rows.push({ system: false, ...this.payload }) }
      else if (this.op === 'update') rows.filter(hit).forEach((r) => Object.assign(r, this.payload))
      else if (this.op === 'delete') tables[this.t] = rows.filter((r) => !hit(r))
      listeners.forEach((l) => l())
      const out = this.op === 'select' ? rows.filter(hit) : null
      res({ data: this.single ? (out?.[0] ?? null) : out, error: null })
    }, 150)).then(ok, ko)
  }
}

export const supabase = {
  from: (t: string) => new Q(t),
  functions: {
    invoke: async (_n: string, o: { body: { email: string; nom: string; role: string } }) => {
      await new Promise((r) => setTimeout(r, 500))
      const r = tables.roles.find((x) => x.key === o.body.role)
      tables.profiles.push({ id: `n${Date.now()}`, role: r?.base ?? 'technicien', role_key: o.body.role, nom: o.body.nom, contact_id: null, active: true })
      return { data: { email: o.body.email, password: 'x', role: o.body.role, emailed: true }, error: null }
    },
  },
  auth: { signOut: async () => {} },
}
export const rolesNow = () => tables.roles as unknown as import('../src/lib/permissions').RoleDef[]
