/**
 * Where the API is, as the bundler knows it.
 *
 * One line, in its own file, because it is the only line in the shared code
 * that belongs to a particular bundler. `import.meta.env` is Vite's; Metro does
 * not evaluate it, and a React Native bundle that reached this file would fail
 * at build time rather than at runtime — so Metro resolves `env.native.ts`
 * beside it instead, and the phone passes its address in explicitly.
 *
 * `VITE_API_URL=same-origin` resolves to `window.location.origin` so a single
 * Spring Boot server can serve both the built SPA and the API on any host.
 */
export function configuredApiUrl(): string {
  const raw = (import.meta.env?.VITE_API_URL as string | undefined)?.trim() ?? ''
  if (raw === 'same-origin') {
    return typeof window !== 'undefined' && window.location?.origin ? window.location.origin : ''
  }
  return raw
}
