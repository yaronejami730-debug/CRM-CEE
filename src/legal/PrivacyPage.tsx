import { useEffect } from 'react'
import './legal.css'

// Identité de l'éditeur : à compléter avec les informations officielles de la société (elles n'apparaissent que si renseignées).
const EDITEUR = { nom: 'Éco CEE', forme: 'SASU', capital: '1 000', siren: '131 644 130', rcs: 'Paris 131 644 130', adresse: '14 rue Delesseux, 75019 Paris', tva: 'FR06 131 644 130', directeur: 'Noam Moïse Benchimol, président', email: 'contact@expressparebrise.io', tel: '' }
const MAJ = '23 octobre 2026'

export default function PrivacyPage() {
  useEffect(() => {
    document.title = 'Politique de confidentialité · Éco CEE'
    const m = document.createElement('meta'); m.name = 'description'; m.content = 'Comment Éco CEE utilise et protège vos données personnelles, et comment exercer vos droits.'
    document.head.appendChild(m); return () => { m.remove() }
  }, [])
  const e = EDITEUR
  const id = [e.forme && `${e.forme}${e.capital ? ` au capital de ${e.capital} €` : ''}`, e.siren && `SIREN ${e.siren}`, e.rcs && `RCS ${e.rcs}`, e.tva && `TVA ${e.tva}`].filter(Boolean).join(' · ')
  return (
    <div className="legal">
      <header><img src="/logo-couleur.png" alt="Éco CEE" /></header>
      <main>
        <h1>Politique de confidentialité et mentions légales</h1>
        <p className="maj">Dernière mise à jour : {MAJ}</p>

        <h2>Qui sommes-nous ?</h2>
        <p><b>{e.nom}</b>{id && <> — {id}</>}{e.adresse && <>, {e.adresse}</>}. Nous remplaçons et réparons les pare-brise et nous nous occupons des démarches avec votre assurance. Nous sommes responsables des données décrites ci-dessous.</p>
        {e.directeur && <p>Directeur de la publication : {e.directeur}.</p>}
        <p>Contact : <b>{e.email}</b>{e.tel && <> · {e.tel}</>}</p>

        <h2>Les données que nous recueillons</h2>
        <ul>
          <li><b>Votre demande de rappel</b> (page web ou formulaire Facebook / Instagram) : nom, numéro de téléphone, adresse e-mail, assureur, informations sur votre véhicule, et votre accord pour être rappelé.</li>
          <li><b>Votre déclaration de sinistre</b> sur notre portail sécurisé : date du sinistre, assureur, avis d’impôt, taxe foncière et photos du pare-brise.</li>
          <li><b>Le suivi de votre dossier</b> : dates d’intervention et échanges avec nos conseillers.</li>
        </ul>
        <p>Nous ne recueillons rien de plus que ce qui sert à traiter votre dossier. Nous n’utilisons pas de cookies publicitaires ni de traceurs de suivi. Seuls des éléments techniques indispensables au fonctionnement du site peuvent être enregistrés sur votre appareil.</p>

        <h2>Pourquoi, et sur quelle base légale ?</h2>
        <ul>
          <li><b>Vous rappeler</b> au sujet de votre demande : votre consentement.</li>
          <li><b>Traiter votre sinistre</b>, organiser l’intervention et gérer le dossier avec votre assurance : l’exécution du service que vous nous demandez.</li>
          <li><b>Respecter nos obligations</b> légales et comptables, et nous protéger en cas de litige : notre intérêt légitime et la loi.</li>
        </ul>
        <p>Vos données ne sont ni vendues ni utilisées pour de la publicité ciblée.</p>

        <h2>Combien de temps les gardons-nous ?</h2>
        <ul>
          <li>Une demande de rappel sans suite : <b>12 mois</b>.</li>
          <li>Un dossier clôturé ou annulé : <b>12 mois</b> après sa clôture, puis suppression de vos documents et photos. Certaines pièces comptables sont conservées plus longtemps lorsque la loi l’impose.</li>
        </ul>

        <h2>Sécurité</h2>
        <p>Les échanges sont chiffrés (HTTPS). Vos documents et photos sont chiffrés avant d’être stockés. Le lien de votre portail est personnel et temporaire. Seuls les membres de notre équipe qui en ont besoin accèdent à votre dossier, et leurs accès sont enregistrés.</p>

        <h2>Qui reçoit vos données ?</h2>
        <p>Uniquement les personnes qui interviennent sur votre dossier : nos conseillers, le technicien et le calibreur qui réalisent l’intervention, et votre assureur pour la prise en charge. Nous faisons aussi appel à des prestataires techniques qui traitent les données pour notre compte :</p>
        <ul>
          <li>un hébergeur de base de données et de fichiers (Supabase) et un hébergeur du site ;</li>
          <li>un service d’envoi d’e-mails et de SMS (Brevo) ;</li>
          <li>un service de lecture automatique de l’avis d’impôt et de l’attestation pour pré-remplir votre dossier (OpenAI), sans conservation des documents par ce service ;</li>
          <li>Meta (Facebook, Instagram), lorsque vous nous contactez via un formulaire publicitaire : Meta nous transmet les informations que vous avez saisies.</li>
        </ul>
        <p>Certains de ces prestataires peuvent être situés hors de l’Union européenne. Dans ce cas, le transfert est encadré par les garanties prévues par le RGPD (clauses contractuelles types).</p>

        <h2>Vos droits</h2>
        <p>Vous pouvez à tout moment demander l’accès à vos données, leur correction, leur suppression, la limitation ou l’opposition à leur traitement, la portabilité, et retirer votre consentement (par exemple ne plus être rappelé). Écrivez-nous à <b>{e.email}</b> ; nous répondons dans un délai d’un mois. Si vous estimez que vos droits ne sont pas respectés, vous pouvez saisir la CNIL (cnil.fr).</p>

        <h2>Suppression de vos données</h2>
        <p>Pour faire supprimer vos données, y compris celles reçues via Facebook ou Instagram, envoyez-nous un e-mail à <b>{e.email}</b> avec le numéro de téléphone utilisé lors de votre demande. Nous confirmons la suppression par retour d’e-mail.</p>

        <h2>Hébergement du site</h2>
        <p>Le site est hébergé par un prestataire d’hébergement web. Les données de dossier sont stockées chez Supabase.</p>

        <h2>Modifications</h2>
        <p>Nous pouvons mettre à jour cette page. La date de dernière mise à jour figure en haut.</p>
      </main>
    </div>
  )
}
