// Contrôles d'un fichier « PDF » avant envoi, sur ses octets, sans bibliothèque :
//   - un vrai PDF commence par « %PDF- » ;
//   - une image renommée en .pdf (JPEG, PNG, WebP, HEIC) est traitée comme une photo : la revue la prend ;
//   - un PDF protégé par mot de passe porte un dictionnaire /Encrypt : le serveur ne pourrait pas le lire.
// Le nombre de pages n'est pas limité : une attestation dans un contrat complet est acceptée telle quelle.

export type PdfVerdict = { kind: 'pdf' } | { kind: 'image'; mime: string } | { kind: 'encrypted' } | { kind: 'not_pdf' }

export const PDF_MESSAGE: Record<Exclude<PdfVerdict['kind'], 'pdf' | 'image'>, string> = {
  encrypted: 'Ce PDF est protégé par un mot de passe. Enregistrez-le sans mot de passe, ou photographiez le document.',
  not_pdf: 'Ce fichier n’est pas un PDF lisible. Choisissez un autre fichier, ou photographiez le document.',
}

const startsWith = (b: Uint8Array, sig: number[], at = 0) => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v)

/** Type d'image d'après les octets magiques, ou null. */
export const imageMime = (b: Uint8Array): string | null => {
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47])) return 'image/png'
  if (startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp'
  if (b.length >= 12 && startsWith(b, [0x66, 0x74, 0x79, 0x70], 4)) return 'image/heic'
  return null
}

/** Le PDF déclare-t-il un chiffrement ? Le mot-clé /Encrypt n'apparaît que dans le trailer (ou le flux xref) d'un PDF protégé. */
export const hasEncryptDictionary = (b: Uint8Array): boolean => {
  const key = [0x2f, 0x45, 0x6e, 0x63, 0x72, 0x79, 0x70, 0x74] // "/Encrypt"
  outer: for (let i = 0; i <= b.length - key.length; i++) {
    for (let j = 0; j < key.length; j++) if (b[i + j] !== key[j]) continue outer
    // « /Encrypt » suivi d'un délimiteur : pas « /EncryptMetadata » seul (qui n'existe de toute façon que dans un dictionnaire /Encrypt).
    const next = b[i + key.length]
    if (next === undefined || next === 0x20 || next === 0x0a || next === 0x0d || next === 0x2f || next === 0x3c || next === 0x5b || next === 0x28) return true
  }
  return false
}

export const checkPdfBytes = (b: Uint8Array): PdfVerdict => {
  const mime = imageMime(b)
  if (mime) return { kind: 'image', mime }
  if (!startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { kind: 'not_pdf' }
  if (hasEncryptDictionary(b)) return { kind: 'encrypted' }
  return { kind: 'pdf' }
}

/** Le même contrôle sur un fichier (≤ 8 Mo : la lecture entière prend quelques millisecondes). */
export const checkPdfFile = async (file: Blob): Promise<PdfVerdict> => checkPdfBytes(new Uint8Array(await file.arrayBuffer()))
