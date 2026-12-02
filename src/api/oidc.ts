/**
 * OIDC sign-in for the console, as an authorization-code flow with PKCE.
 *
 * Uses standard OIDC discovery (`/.well-known/openid-configuration`) so it works identically with
 * the embedded Spring Authorization Server or any detached OIDC provider later.
 *
 * Public client, so no secret: PKCE is what stops an intercepted code being
 * exchanged by someone else. `state` is checked on return, which is what stops a
 * code being planted by a third party.
 */

import { UserFacingError } from './problems'

const STORAGE_KEY = 'csp.oidc.pending'

export interface OidcConfig {
  issuerUri: string
  clientId: string
  redirectUri: string
}

interface OidcEndpoints {
  authorizationEndpoint: string
  tokenEndpoint: string
}

async function discoverEndpoints(issuerUri: string): Promise<OidcEndpoints> {
  const response = await fetch(`${issuerUri}/.well-known/openid-configuration`)
  if (!response.ok) {
    throw new UserFacingError('Sign-in service could not be reached. Please try again.')
  }
  const metadata = (await response.json()) as {
    authorization_endpoint?: string
    token_endpoint?: string
  }
  if (!metadata.authorization_endpoint || !metadata.token_endpoint) {
    throw new UserFacingError('Sign-in service configuration is incomplete.')
  }
  return {
    authorizationEndpoint: metadata.authorization_endpoint,
    tokenEndpoint: metadata.token_endpoint,
  }
}

export function configFromEnv(): OidcConfig | null {
  const rawIssuer = (import.meta.env?.VITE_OIDC_ISSUER as string | undefined)?.trim() ?? ''
  const rawApi = (import.meta.env?.VITE_API_URL as string | undefined)?.trim() ?? ''
  const issuerUri =
    rawIssuer === 'same-origin' || (!rawIssuer && rawApi === 'same-origin')
      ? typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : ''
      : rawIssuer
  if (!issuerUri) return null
  return {
    issuerUri: issuerUri.replace(/\/$/, ''),
    clientId: (import.meta.env?.VITE_OIDC_CLIENT_ID as string | undefined)?.trim() || 'csp-console',
    redirectUri: `${window.location.origin}/console/signed-in`,
  }
}

/** Discover endpoints and send the browser to the OIDC provider. Does not return. */
export async function beginSignIn(config: OidcConfig): Promise<void> {
  const endpoints = await discoverEndpoints(config.issuerUri)
  const verifier = randomString(64)
  const state = randomString(24)

  // sessionStorage, not localStorage: this is in flight for seconds and must not
  // outlive the tab. The verifier is the secret half of PKCE.
  sessionStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({ verifier, state, tokenEndpoint: endpoints.tokenEndpoint }),
  )

  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: 'openid profile email',
    state,
    code_challenge: await sha256Base64Url(verifier),
    code_challenge_method: 'S256',
  })

  window.location.assign(`${endpoints.authorizationEndpoint}?${params}`)
}

export interface OidcResult {
  accessToken: string
  refreshToken?: string
  expiresIn: number
}

/**
 * Handle the redirect back.
 *
 * Returns null when this is not a redirect, so a plain visit to the callback URL
 * does nothing rather than throwing.
 */
export async function completeSignIn(config: OidcConfig): Promise<OidcResult | null> {
  const query = new URLSearchParams(window.location.search)
  const code = query.get('code')
  if (!code) {
    const error = query.get('error')
    if (error) {
      /*
       * The provider's own wording, which is written for a developer reading a
       * spec — "invalid_request: PKCE code challenge required". Logged, not
       * shown; an officer gets a sentence about what to do instead.
       */
      // eslint-disable-next-line no-console
      console.error('[csp] sign-in returned an error', error, query.get('error_description'))
      throw new UserFacingError('That sign-in did not complete. Try again.')
    }
    return null
  }

  const pending = sessionStorage.getItem(STORAGE_KEY)
  sessionStorage.removeItem(STORAGE_KEY)
  if (!pending) throw new UserFacingError('That sign-in did not start here. Try again.')

  const { verifier, state, tokenEndpoint } = JSON.parse(pending) as {
    verifier: string
    state: string
    tokenEndpoint?: string
  }
  // Without this check, a code planted by a third party would be exchanged as if
  // the officer had asked for it.
  if (query.get('state') !== state) {
    throw new UserFacingError('That sign-in could not be verified. Try again.')
  }

  const endpoint = tokenEndpoint || (await discoverEndpoints(config.issuerUri)).tokenEndpoint
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      code,
      code_verifier: verifier,
    }),
  })

  if (!response.ok) {
    // Named the product a moment ago — "the authorization server refused that sign-in" means
    // nothing to somebody whose IT department chose it.
    // eslint-disable-next-line no-console
    console.error('[csp] token exchange failed', response.status, await response.text())
    throw new UserFacingError(
      'Your account could not be signed in. Ask your administrator to check it.',
    )
  }

  const token = (await response.json()) as {
    access_token: string
    refresh_token?: string
    expires_in: number
  }

  // Drop the code from the address bar so a refresh does not try to reuse it —
  // the authorization server only honours a code once, and the second attempt is
  // a confusing failure.
  window.history.replaceState({}, '', config.redirectUri.replace(window.location.origin, ''))

  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresIn: token.expires_in,
  }
}

function randomString(bytes: number): string {
  const buffer = new Uint8Array(bytes)
  crypto.getRandomValues(buffer)
  return base64Url(buffer)
}

async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return base64Url(new Uint8Array(digest))
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}
