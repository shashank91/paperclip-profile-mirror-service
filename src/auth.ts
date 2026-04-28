export interface TokenClaims {
  sub: string;
  exp: number;
  iss: string;
}

interface JwksKey {
  kty: string;
  kid: string;
  use: string;
  n: string;
  e: string;
  alg: string;
}

interface Jwks {
  keys: JwksKey[];
}

// Cache JWKS in memory for the Worker's lifetime to avoid fetching on every request.
let cachedJwks: Jwks | null = null;

async function fetchJwks(region: string, userPoolId: string): Promise<Jwks> {
  if (cachedJwks) return cachedJwks;
  const url = `https://cognito-idp.${region}.amazonaws.com/${userPoolId}/.well-known/jwks.json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch JWKS: ${res.status}`);
  cachedJwks = (await res.json()) as Jwks;
  return cachedJwks;
}

function base64UrlToUint8Array(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importRsaPublicKey(n: string, e: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    { kty: 'RSA', n, e, alg: 'RS256', use: 'sig', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
}

function decodeJwtPart(part: string): unknown {
  const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(
    part.length + ((4 - (part.length % 4)) % 4), '=',
  ));
  return JSON.parse(json);
}

export async function validateCognitoJwt(
  token: string,
  region: string,
  userPoolId: string,
): Promise<TokenClaims> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed JWT');

  const header = decodeJwtPart(parts[0]) as { kid?: string; alg?: string };
  if (header.alg !== 'RS256') throw new Error('Expected RS256');

  const payload = decodeJwtPart(parts[1]) as TokenClaims & { iss?: string };

  const expectedIssuer = `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`;
  if (payload.iss !== expectedIssuer) throw new Error('Invalid issuer');

  if (Date.now() >= payload.exp * 1000) throw new Error('Token expired');

  const jwks = await fetchJwks(region, userPoolId);
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Matching JWKS key not found');

  const publicKey = await importRsaPublicKey(jwk.n, jwk.e);

  const signingInput = `${parts[0]}.${parts[1]}`;
  const signatureBytes = base64UrlToUint8Array(parts[2]);
  // Ensure we pass an ArrayBuffer (not SharedArrayBuffer) to crypto.subtle.verify
  const signature = new Uint8Array(signatureBytes).buffer as ArrayBuffer;

  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    signature,
    new TextEncoder().encode(signingInput),
  );

  if (!valid) throw new Error('Invalid signature');

  return { sub: payload.sub, exp: payload.exp, iss: payload.iss! };
}
