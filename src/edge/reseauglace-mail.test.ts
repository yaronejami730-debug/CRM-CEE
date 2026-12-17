import { describe, expect, it } from 'vitest'
import { deReseauGlace, lireMail, messageDossier, nomNet, plaqueNette } from '../../supabase/functions/reseauglace-mail/lib'

const TXT = ` Réponse à votre signalement\r\nLe problème a été remonté au service concerné.\r\n͏‌ ͏‌\r\n[image: ReseauGlass] <https://app.reseauglass.fr>\r\n\r\nRéponse à votre signalement\r\n\r\nBonjour,\r\n\r\n\r\nVotre signalement du 20/11/2026\r\n\r\n« le recherche SIV ne fonction pas »\r\nDossier concerné\r\nN° de dossier 231438\r\nClient TERESO MACHADO\r\nImmatriculation GJ-142-DZ\r\n\r\n\r\nNotre équipe a répondu à votre signalement (Problème technique / IT) :\r\n\r\n\r\nLe problème a été remonté au service concerné.\r\nVoir la réponse <https://app.reseauglass.fr/folder/show/231438>\r\n\r\n\r\n\r\nReseauGlass\r\n`

describe('e-mail Réseau Glace', () => {
  it('lit le dossier, le client, la plaque et le texte', () => {
    const m = lireMail('[ReseauGlass] Réponse à votre signalement : TERESO MACHADO - GJ-142-DZ', TXT)
    expect(m.rg_dossier).toBe('231438')
    expect(m.client).toBe('TERESO MACHADO')
    expect(m.plaque).toBe('GJ-142-DZ')
    expect(m.titre).toBe('Réponse à votre signalement')
    expect(m.texte).toContain('Le problème a été remonté au service concerné.')
    expect(m.texte).not.toContain('Immatriculation')
    expect(m.texte).not.toContain('Dossier concerné')
    expect(messageDossier(m).startsWith('Réponse à votre signalement\n')).toBe(true)
  })
  it('expéditeur, plaque, nom', () => {
    expect(deReseauGlace('ReseauGlass <gestion@reseauglass.fr>')).toBe(true)
    expect(deReseauGlace('client@gmail.com')).toBe(false)
    expect(plaqueNette('gj 142-dz')).toBe('GJ142DZ')
    expect(nomNet('Téréso  Machado')).toBe('TERESO MACHADO')
  })
})

describe('e-mail « Nouveau message sur le dossier » (vrai format, 26/11/2026)', () => {
  const HTML = `<html><head><title>[ReseauGlass] Notification : Bonjour,Avez-vous</title><style>a{}</style></head><body><div style="display:none;font-size:1px">Bonjour,Avez-vous pu faire le point</div><table><tr><td><h1>Nouveau message sur le dossier</h1><p><p>Bonjour,</p><p><strong>Avez-vous pu faire le point avec la cliente ?&nbsp;</strong></p><p><strong>Je vous remercie par avance de votre retour.</strong></p><p>Cordialement,</p></p><table><tr><td>N° de dossier</td><td>231806</td></tr><tr><td>Client</td><td>SARAH MAGHRAOUI</td></tr><tr><td>Immatriculation</td><td>CL-077-JA</td></tr></table><p>Action réalisée par SALMA F.</p><a href="https://app.reseauglass.fr/folder/show/231806">Ouvrir le dossier SARAH MAGHRAOUI - CL-077-JA</a></td></tr></table><p>ReseauGlass</p></body></html>`
  it('lit le HTML', async () => {
    const { sansHtml } = await import('../../supabase/functions/reseauglace-mail/lib')
    const m = lireMail('[ReseauGlass] Nouveau message sur le dossier : SARAH MAGHRAOUI - CL-077-JA', sansHtml(HTML))
    expect(m.rg_dossier).toBe('231806')
    expect(m.client).toBe('SARAH MAGHRAOUI')
    expect(m.plaque).toBe('CL-077-JA')
    expect(m.titre).toBe('Nouveau message sur le dossier')
    expect(m.texte).toContain('Avez-vous pu faire le point avec la cliente ?')
    // 10/12/2026 : l'agent devient l'auteur du message (« 🏢 SALMA F. · Reseauglass »), plus dans le texte
    expect(m.auteur).toBe('SALMA F.')
    expect(m.texte).not.toContain('Action réalisée par')
    expect(m.texte).not.toContain('231806')
    expect(m.texte.match(/Avez-vous/g)?.length).toBe(1)
  })
  it('texte brut coupé à 75 caractères : le message est complet, Bonjour compris, en un paragraphe (10/12/2026)', () => {
    const t = 'Nouveau message sur le dossier\n\nTâche : Verif\'BDG\nStatut : En attente de validation\n\nBonjour, j\'ai essayé de contacter le client à plusieurs reprises afin de\nfaire le point avec lui.\n\nCordialement.\nN° de dossier 234362\nClient TLM EURL\nImmatriculation BL-904-EP\n\nAction réalisée par ALI F.\nOuvrir le dossier TLM EURL - BL-904-EP\n'
    const m = lireMail('[ReseauGlass] Nouveau message sur le dossier : TLM EURL - BL-904-EP', t)
    expect(m.texte).toContain('Bonjour, j\'ai essayé de contacter le client à plusieurs reprises afin de faire le point avec lui.')
    expect(m.texte).not.toContain('Cordialement')
    expect(m.auteur).toBe('ALI F.'); expect(m.tache).toBe('Verif\'BDG')
  })
})

describe('e-mail sans « Bonjour » (vérif BDG)', () => {
  it('corps après le titre', async () => {
    const { sansHtml } = await import('../../supabase/functions/reseauglace-mail/lib')
    const H = `<html><head><title>x</title></head><body><div style="display:none">Tâche</div><h1>Vérification bris de glace</h1><p>Tâche : Verif&#39;BDG<br>Statut : En attente de validation</p><table><tr><td>N° de dossier</td><td>231806</td></tr><tr><td>Client</td><td>SARAH MAGHRAOUI</td></tr><tr><td>Immatriculation</td><td>CL-077-JA</td></tr></table><p>Action réalisée par SALMA F.</p><a>Ouvrir le dossier SARAH MAGHRAOUI - CL-077-JA</a></body></html>`
    const m = lireMail('[ReseauGlass] Vérification bris de glace : SARAH MAGHRAOUI - CL-077-JA', sansHtml(H))
    expect(m.titre).toBe('Vérification bris de glace')
    expect(m.texte.startsWith("Tâche : Verif'BDG")).toBe(true)
    expect(m.texte).toContain('Statut : En attente de validation')
    expect(m.texte).not.toContain('Vérification bris de glace')
  })
  it('texte brut : « client afin de… » reste dans le message, le vrai client vient de l’encadré', () => {
    const t = "Bonjour,\n\nJ'ai contacté le client afin d'effectuer la déclaration. Celui-ci souhaite\nclient afin de passer par vos services.\n\nCordialement\nN° de dossier 232333\nClient ADRIEN FELIZ BOTO\nImmatriculation CG-351-XF\n\nOuvrir le dossier ADRIEN FELIZ BOTO - CG-351-XF"
    const m = lireMail('[ReseauGlass] Nouveau message sur le dossier : ADRIEN FELIZ BOTO - CG-351-XF', t)
    expect(m.client).toBe('ADRIEN FELIZ BOTO')
    expect(m.rg_dossier).toBe('232333')
    expect(m.texte).toContain('client afin de passer')
    expect(m.texte).not.toContain('ADRIEN')
  })
})
