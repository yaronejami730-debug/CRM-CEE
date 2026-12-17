// Jeton du lien client : 32 octets aléatoires (256 bits), en base64url (43 caractères). Seule son empreinte SHA-256 est stockée.
// Partagé par send-client-link (qui le crée) et client-portal (qui le vérifie). Logique pure, testée par vitest sans Deno ni réseau.
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function generateToken(rnd: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const bytes = rnd(32)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
