import { supabase } from '../supabase'

// Compte d'accès d'une fiche (technicien, partenaire, calibreur) : création avec mail « crée ton mot de passe », ou rattachement d'un compte qui existe déjà
// avec la même adresse (cas fréquent : ancienne fiche supprimée, le compte était resté sans fiche).
export interface ResultatCompte { ok: boolean; texte: string }
const message = async (error: unknown, defaut: string): Promise<string> => { try { const r = (error as { context?: Response } | null)?.context; if (r) return ((await r.json()) as { error?: string }).error ?? defaut } catch { /* défaut */ } return defaut }

export async function creerOuLierCompte(o: { email: string; nom: string; role: 'technicien' | 'calibreur'; contactId: string }): Promise<ResultatCompte> {
  const { data, error } = await supabase.functions.invoke('admin-users', { body: { email: o.email, nom: o.nom, role: o.role } })
  if (!error && data?.id) {
    await supabase.from('profiles').update({ contact_id: o.contactId }).eq('id', data.id)
    return data.emailed ? { ok: true, texte: `✓ Compte créé : un mail est parti à ${data.email}, la personne choisit son mot de passe depuis ce mail.` }
      : { ok: false, texte: `Compte créé, mais le mail n’a pas pu partir. Accès provisoire (affiché une seule fois) : ${data.email} / ${data.password}` }
  }
  const m = await message(error, 'Compte non créé.')
  if (!/déjà un compte/i.test(m)) return { ok: false, texte: m }
  // Le compte existe déjà : on le retrouve par son adresse et on le rattache à cette fiche
  const l = await supabase.functions.invoke('admin-users', { body: { action: 'list' } })
  const u = ((l.data?.users ?? []) as { id: string; email: string }[]).find((x) => x.email.toLowerCase() === o.email.trim().toLowerCase())
  if (!u) return { ok: false, texte: 'Un compte existe déjà avec cette adresse, mais je ne le retrouve pas. Regarde dans Réglages › Utilisateurs.' }
  const p = await supabase.from('profiles').select('id,nom,contact_id').eq('id', u.id).maybeSingle()
  const prof = p.data as { id: string; nom: string | null; contact_id: string | null } | null
  if (prof?.contact_id && prof.contact_id !== o.contactId) return { ok: false, texte: `Cette adresse est déjà utilisée par le compte de « ${prof.nom ?? 'un autre utilisateur'} », lié à une autre fiche. Utilise une autre adresse.` }
  await supabase.from('profiles').update({ contact_id: o.contactId, active: true }).eq('id', u.id)
  const r = await supabase.functions.invoke('admin-users', { body: { action: 'reset_password', id: u.id, send: true } })
  if (r.error || !r.data?.emailed) return { ok: false, texte: `Le compte existant (« ${prof?.nom ?? u.email} ») est maintenant relié à cette fiche, mais le mail n’a pas pu partir. Utilise « Mot de passe oublié » sur la page de connexion.` }
  return { ok: true, texte: `✓ Un compte existait déjà avec cette adresse (« ${prof?.nom ?? u.email} ») : je l’ai relié à cette fiche et un mail est parti à ${u.email} pour choisir un mot de passe.` }
}
