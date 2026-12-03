/**
 * The same names, answered for React Native.
 *
 * The phone app has no console and no OIDC sign-in — a member verifies with a
 * code to the phone on their record — so there is nothing here to configure
 * and no server session to end. Metro prefers `.native.ts` over `.ts`, which
 * is what keeps Vite's `import.meta.env` out of the phone bundle (see
 * `env.native.ts` for the same pattern).
 *
 * The stubs are honest about it: configuration is absent, sign-in is refused
 * rather than half-started, and the sign-out helpers report that nothing was
 * done, so a caller that ever reached them on a phone would sign out locally
 * and say the server session was not ended.
 */

import { UserFacingError } from './problems'

export interface OidcConfig {
  issuerUri: string
  clientId: string
  redirectUri: string
}

export interface OidcResult {
  accessToken: string
  refreshToken?: string
  idToken?: string
  expiresIn: number
}

export function configFromEnv(): OidcConfig | null {
  return null
}

export async function beginSignIn(_config: OidcConfig): Promise<void> {
  throw new UserFacingError('Console sign-in is not available on the phone app.')
}

export async function completeSignIn(_config: OidcConfig): Promise<OidcResult | null> {
  return null
}

export async function revokeRefreshToken(
  _config: OidcConfig,
  _refreshToken: string,
): Promise<boolean> {
  return false
}

export async function beginSignOut(_config: OidcConfig, _idToken: string): Promise<boolean> {
  return false
}
