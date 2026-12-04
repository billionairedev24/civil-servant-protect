import { useCallback, useEffect, useState } from 'react'
import { NativeModules, StatusBar, View } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { ApiProvider } from '../../src/api/provider'
import { AuthProvider, useAuth } from '../../src/api/auth'
import { LANGS, LangProvider, fill, useT, type Lang } from '../../src/i18n'
import { C } from '../../src/theme/tokens'
import { API_URL } from './env'
import { deviceTokenStore, forgetEverything, readStoredLang, rememberLang } from './storage'
import { availableLock, lockName, unlock, type Lock } from './biometrics'
import { Button, Screen, Sub, Title } from './ui'
import { JoinScreen } from './screens/Join'
import { HomeScreen } from './screens/Home'
import { CardScreen } from './screens/Card'
import { BenefitCaseScreen } from './screens/BenefitCase'
import { BenefitCaseTrackScreen } from './screens/Track'
import { CoverScreen } from './screens/Cover'
import { BeneficiariesScreen } from './screens/Beneficiaries'
import { ContributionsScreen } from './screens/Contributions'
import { FamilyScreen } from './screens/Family'
import { MoreScreen } from './screens/More'

/**
 * The phone app.
 *
 * Everything below `ApiProvider` is the code the web runs: the same client, the
 * same query hooks, the same i18n table, the same benefit-case wizard. What this file
 * supplies is the three things a handset answers differently — where the API is,
 * where a session is kept, and the lock on the front door.
 */
export default function App() {
  return (
    <SafeAreaProvider>
      {/* Android 15 draws edge-to-edge and ignores a status-bar colour, which is
        why only the icon style is set here. */}
      <StatusBar barStyle="dark-content" />
      {/*
        The token store is passed in rather than picked up, because the shared
        provider must not import a native module — the browser bundles the
        same file. The token itself is held in memory only (see storage.ts):
        MMKV keeps the protection card and the joining in flight, never the
        session, so signing out — or closing the app — ends it.
      */}
      <ApiProvider baseUrl={API_URL} tokens={deviceTokenStore()}>
        <AuthProvider>
          <Shell />
        </AuthProvider>
      </ApiProvider>
    </SafeAreaProvider>
  )
}

type Screen = 'home' | 'card' | 'claim' | 'track' | 'cover' | 'benes' | 'contrib' | 'family' | 'more'

/**
 * The handset's own language, for a first launch with nothing stored yet.
 *
 * No new dependency: `Intl` (Hermes) reports the device locale, and
 * `I18nManager.localeIdentifier` is the fallback where it does not. Only a
 * language the table actually has is returned — a handset in French still
 * opens in English, which is the table's fallback, not a crash.
 */
function deviceLang(): Lang | null {
  try {
    const tag: string | undefined =
      typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().locale : undefined
    const raw =
      tag ??
      (NativeModules.I18nManager as { localeIdentifier?: string } | undefined)?.localeIdentifier
    if (!raw) return null
    const code = raw.replace('_', '-').split('-')[0].toLowerCase()
    return LANGS.some(([c]) => c === code) ? (code as Lang) : null
  } catch {
    return null
  }
}

function Shell() {
  const t = useT()
  const { signedIn, signOut } = useAuth()
  // Changed from the More screen, which is where somebody handing their phone
  // to a relative can reach it.
  //
  // The stored language wins; a first launch with nothing stored reads the
  // device locale, so a handset in Hausa does not open in English. Every
  // cold start used to be English because this was a plain useState('en').
  const [lang, setLangState] = useState<Lang>(() => readStoredLang() ?? deviceLang() ?? 'en')
  const setLang = useCallback((l: Lang) => {
    rememberLang(l)
    setLangState(l)
  }, [])
  const [screen, setScreen] = useState<Screen>('home')
  const [locked, setLocked] = useState(true)
  // What this handset actually offers, so the copy names it rather than
  // assuming a reader that half these phones do not have.
  const [lock, setLock] = useState<Lock>('none')

  useEffect(() => {
    void availableLock().then(setLock)
  }, [])

  /*
   * The lock is asked for once, when the app opens with a session already on
   * the device. Not on every screen: this is a lock on a handset that gets
   * passed around, not a second authentication — the server has already been
   * satisfied by the token.
   */
  const ask = useCallback(async (prompt: string) => {
    setLocked(!(await unlock(prompt)))
  }, [])

  useEffect(() => {
    if (signedIn) void ask(t.ph_lock_prompt)
    else setLocked(false)
  }, [signedIn, ask])

  const leave = () => {
    // The card goes with the session. The next person holding this phone is
    // not them.
    forgetEverything()
    signOut()
    setScreen('home')
  }

  return (
    <LangProvider lang={lang}>
      <View style={{ flex: 1, backgroundColor: C.surface }}>
        {!signedIn ? (
          <JoinScreen onIn={() => setScreen('home')} lang={lang} setLang={setLang} />
        ) : locked ? (
          <Screen>
            <Title style={{ marginTop: 80 }}>{t.ph_lock_title}</Title>
            <Sub>
              {fill(t.ph_lock_body, { lock: lockName(t, lock) })}
            </Sub>
            <Button label={t.ph_lock_retry} onPress={() => void ask(t.ph_lock_prompt)} style={{ marginTop: 20 }} />
            <Button label={t.ph_lock_signout} kind="quiet" onPress={leave} style={{ marginTop: 6 }} />
          </Screen>
        ) : (
          <>
            {screen === 'home' && <HomeScreen go={setScreen} />}
            {screen === 'card' && <CardScreen />}
            {screen === 'cover' && <CoverScreen />}
            {screen === 'claim' && <BenefitCaseScreen onDone={() => setScreen('track')} />}
            {screen === 'track' && <BenefitCaseTrackScreen />}
            {screen === 'benes' && <BeneficiariesScreen />}
            {screen === 'contrib' && <ContributionsScreen />}
            {screen === 'family' && <FamilyScreen />}
            {screen === 'more' && (
              <MoreScreen lang={lang} setLang={setLang} go={setScreen} onSignOut={leave} />
            )}
            {screen !== 'home' && (
              <View style={{ padding: 16, paddingTop: 0 }}>
                <Button label={t.back} kind="quiet" onPress={() => setScreen('home')} />
              </View>
            )}
          </>
        )}
      </View>
    </LangProvider>
  )
}
