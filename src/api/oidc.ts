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
  /**
   * The RP-initiated logout endpoint (`end_session_endpoint` in discovery).
   *
   * Spring Authorization Server publishes it by default and serves it at
   * `/connect/logout`; a detached provider may not publish one, in which case
   * sign-out cannot end the server session and stays local-only (see
   * {@link beginSignOut}).
   */
  endSessionEndpoint?: string
  /** The token revocation endpoint (`revocation_endpoint` in discovery). */
  revocationEndpoint?: string
}

async function discoverEndpoints(issuerUri: string, timeoutMs?: number): Promise<OidcEndpoints> {
  const response = await fetchWithTimeout(
    `${issuerUri}/.well-known/openid-configuration`,
    {},
    timeoutMs,
  )
  if (!response.ok) {
    throw new UserFacingError('Sign-in service could not be reached. Please try again.')
  }
  const metadata = (await response.json()) as {
    authorization_endpoint?: string
    token_endpoint?: string
    end_session_endpoint?: string
    revocation_endpoint?: string
  }
  if (!metadata.authorization_endpoint || !metadata.token_endpoint) {
    throw new UserFacingError('Sign-in service configuration is incomplete.')
  }
  return {
    authorizationEndpoint: metadata.authorization_endpoint,
    tokenEndpoint: metadata.token_endpoint,
    endSessionEndpoint: metadata.end_session_endpoint,
    revocationEndpoint: metadata.revocation_endpoint,
  }
}

/** A fetch that gives up after `ms`, so a dead sign-in service cannot hang sign-out. */
async function fetchWithTimeout(input: string, init: RequestInit, ms?: number): Promise<Response> {
  if (ms === undefined) return fetch(input, init)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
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
    // `prompt=login`: the authorization server must ask for the password on
    // every console sign-in, even when its own session cookie is still alive.
    // Without it, an officer who lost the in-memory token on a refresh — the
    // console keeps tokens in memory only, by design for shared machines —
    // clicked "Continue to sign in" and sailed straight back in without a
    // password, and the same happened after the 20-minute idle expiry. The
    // session loss on refresh was real; the re-authentication was not.
    //
    // The parameter alone does not do it: Spring Authorization Server does not
    // interpret `prompt`, so the server enforces it in
    // PromptLoginReauthenticationFilter, which drops the server-side
    // authentication on a fresh `prompt=login` authorize request and only
    // issues a code once the password login for that attempt has happened.
    // Keep sending it — it is the OIDC-standard signal, and a detached
    // provider later may honour it directly.
    prompt: 'login',
  })

  window.location.assign(`${endpoints.authorizationEndpoint}?${params}`)
}

export interface OidcResult {
  accessToken: string
  refreshToken?: string
  /**
   * The ID token, kept in memory for sign-out: RP-initiated logout hands it
   * back as `id_token_hint`, and Spring Authorization Server requires the
   * hint. Absent only if the provider did not issue one, in which case
   * sign-out stays local-only (see {@link beginSignOut}).
   */
  idToken?: string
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
    id_token?: string
    expires_in: number
  }

  // Drop the code from the address bar so a refresh does not try to reuse it —
  // the authorization server only honours a code once, and the second attempt is
  // a confusing failure.
  window.history.replaceState({}, '', config.redirectUri.replace(window.location.origin, ''))

  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    idToken: token.id_token,
    expiresIn: token.expires_in,
  }
}

/**
 * Revoke the console's refresh token at the authorization server.
 *
 * The server's RP-initiated logout ends the browser session but does not
 * revoke tokens, so a refresh token kept past sign-out could still mint a
 * new access token — a session that ends and then resurrects itself. This
 * kills it first. Best effort by design: it returns false rather than
 * throwing, and the caller drops the token locally either way — a revocation
 * that fails must not leave the officer signed in.
 *
 * Public client, so the client authenticates with its `client_id` in the
 * body, as RFC 7009 allows; no secret is involved.
 */
export async function revokeRefreshToken(config: OidcConfig, refreshToken: string): Promise<boolean> {
  try {
    const endpoints = await discoverEndpoints(config.issuerUri, 5000)
    if (!endpoints.revocationEndpoint) return false
    const response = await fetchWithTimeout(
      endpoints.revocationEndpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          token: refreshToken,
          token_type_hint: 'refresh_token',
          client_id: config.clientId,
        }),
      },
      5000,
    )
    return response.ok
  } catch {
    return false
  }
}

/**
 * End the console session at the authorization server — the second half of
 * sign-out, after the local tokens are already gone.
 *
 * Drives the browser through the OIDC RP-initiated logout endpoint
 * (`end_session_endpoint`, `/connect/logout` on Spring Authorization Server),
 * with the ID token as `id_token_hint` and a `post_logout_redirect_uri` back
 * to `/console`. The server validates the hint, invalidates its session, and
 * sends the browser back — so the next sign-in is a fresh authorize request
 * with no server session behind it, and the password is demanded again.
 *
 * This is a navigation, not a fetch: the server's session lives in a cookie
 * the SPA cannot clear, and only a request the browser itself makes carries
 * it. The plain Spring Security `POST /logout` is not the route — it is
 * CSRF-protected and the SPA holds no CSRF token — while the OIDC endpoint
 * accepts a GET and is the one the server publishes in discovery.
 *
 * Returns false when the server cannot be reached or publishes no logout
 * endpoint, in which case the caller has already signed out locally and says
 * so; the server session then lives until it expires on its own.
 */
export async function beginSignOut(config: OidcConfig, idToken: string): Promise<boolean> {
  let endpoints: OidcEndpoints
  try {
    endpoints = await discoverEndpoints(config.issuerUri, 5000)
  } catch {
    return false
  }
  if (!endpoints.endSessionEndpoint) return false
  const params = new URLSearchParams({
    id_token_hint: idToken,
    // Registered on the server as base + "/console" (AuthServerConfig), the
    // same registration the sign-in redirect already depends on — wherever
    // sign-in works, this matches.
    post_logout_redirect_uri: `${window.location.origin}/console`,
  })
  window.location.assign(`${endpoints.endSessionEndpoint}?${params}`)
  return true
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
