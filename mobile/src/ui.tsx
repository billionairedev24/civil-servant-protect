import type { ReactNode } from 'react'
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type StyleProp, type TextInputProps, type TextStyle, type ViewStyle,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { C } from '../../src/theme/tokens'
import { LANGS, type Lang } from '../../src/i18n'

/** The hairline between table rows — one value, not a literal per screen. */
const ROW_LINE = '#EFEEE8'

/**
 * The same palette the web uses, in React Native's idiom.
 *
 * `C` is the shared token object — plain data, which is why it crosses to a
 * platform with no CSS at all. What cannot cross is the layout: the web's
 * `tokens.css` is class-based and Metro has no stylesheet, so these are the
 * handful of shapes the phone screens need, written once here rather than
 * inline in every screen.
 */

/** The spec's 44px minimum, as a constant rather than a number people remember. */
export const TAP = 44

export function Screen({
  children,
  scroll = true,
  pad = 20,
}: {
  children: ReactNode
  scroll?: boolean
  pad?: number
}) {
  const inner = (
    <View style={{ paddingHorizontal: pad, paddingBottom: 28, paddingTop: 8, flexGrow: 1 }}>
      {children}
    </View>
  )
  return (
    <SafeAreaView style={s.screen} edges={['top', 'bottom']}>
      {scroll ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1 }}
          showsVerticalScrollIndicator={false}
        >
          {inner}
        </ScrollView>
      ) : (
        inner
      )}
    </SafeAreaView>
  )
}

export function Title({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[s.title, style]}>{children}</Text>
}

export function Sub({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[s.sub, style]}>{children}</Text>
}

export function Kicker({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[s.kicker, style]}>{children}</Text>
}

export function Card({
  children,
  style,
  tone = 'plain',
}: {
  children: ReactNode
  style?: StyleProp<ViewStyle>
  tone?: 'plain' | 'green' | 'ochre' | 'clay'
}) {
  return <View style={[s.card, TONES[tone], style]}>{children}</View>
}

const TONES: Record<string, ViewStyle> = {
  plain: { backgroundColor: C.white, borderColor: C.line },
  green: { backgroundColor: C.gTint, borderColor: C.gBorder },
  ochre: { backgroundColor: C.ochreBg, borderColor: C.ochreBorder },
  clay: { backgroundColor: C.clayBg, borderColor: C.clay },
}

/**
 * The one table container: a Card with the vertical padding pulled in, so a
 * table's first and last rows sit the same distance from its edges on every
 * screen. Cover, Card, Contributions and Track each wrote
 * `Card style={{ paddingVertical: 2 }}` (Contributions and Track: 4) inline.
 */
export function Table({
  children,
  style,
}: {
  children: ReactNode
  style?: StyleProp<ViewStyle>
}) {
  return <Card style={[{ paddingVertical: 2 }, style]}>{children}</Card>
}

/**
 * One shared row chrome for table rows that are not a key/value pair — ledger
 * months, papers, people. The same padding, gap and hairline as RecordRow,
 * so a table reads as one grid rather than a stack of boxes each drawing its
 * own dividers at its own spacing.
 */
export function TableRow({ children, last }: { children: ReactNode; last?: boolean }) {
  return <View style={[s.tableRow, last && { borderBottomWidth: 0 }]}>{children}</View>
}

/** The header row of a table: column names, small capitals, muted. */
export function TableHeader({ left, right }: { left: string; right?: string }) {
  return (
    <View style={s.tableHead}>
      <Text style={[s.tableHeadLabel, { flex: 1 }]}>{left}</Text>
      {right ? <Text style={[s.tableHeadLabel, { textAlign: 'right' }]}>{right}</Text> : null}
    </View>
  )
}

/**
 * The one input style on the phone.
 *
 * Three screens each wrote their own — Beneficiaries (border 1 / line3 /
 * radius 9 / surface, 44 tall), BenefitCase (border 1.5 / line / radius 10 /
 * white) and Join (border 1 / line3 / radius 9 / surface, 52 tall) — the
 * native half of the web's missing `.field` class: the same box drawn three
 * ways. This is the box now; what differs per field is the text in it, passed
 * through `style` — the code field's wide letterspacing, the share field's
 * centred bold figures.
 */
export function Input(props: TextInputProps) {
  return <TextInput {...props} style={[s.input, props.style]} />
}

/** The label over a field — one size, one weight, one colour. */
export function FieldLabel({
  children,
  style,
}: {
  children: ReactNode
  style?: StyleProp<TextStyle>
}) {
  return <Text style={[s.fieldLabel, style]}>{children}</Text>
}

export function Button({
  label,
  onPress,
  kind = 'primary',
  disabled,
  busy,
  style,
}: {
  label: string
  onPress: () => void
  kind?: 'primary' | 'secondary' | 'quiet'
  disabled?: boolean
  busy?: boolean
  style?: StyleProp<ViewStyle>
}) {
  const off = disabled || busy
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(off) }}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [
        s.button,
        kind === 'primary' && { backgroundColor: C.g },
        kind === 'secondary' && { backgroundColor: C.white, borderWidth: 1, borderColor: C.line3 },
        // Quiet is a text action, not a button: centred on its own line rather
        // than a full-width transparent row under the primary.
        kind === 'quiet' && { backgroundColor: 'transparent', alignSelf: 'center' },
        off && { opacity: 0.55 },
        pressed && !off && { opacity: 0.85 },
        style,
      ]}
    >
      {busy && <ActivityIndicator color={kind === 'primary' ? '#F2F7F4' : C.g} />}
      <Text
        style={[
          s.buttonLabel,
          kind === 'primary' ? { color: '#F2F7F4' } : { color: kind === 'quiet' ? C.mut : C.ink },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  )
}

/**
 * Spinner plus the "Loading…" line, for a screen whose data has not arrived
 * yet — the native half of the web's `LoadingLine` in
 * `src/components/Spinner.tsx`. Same idea, platform idiom: the
 * ActivityIndicator is the spinner here, so no second loader is invented
 * per screen.
 */
export function Loading({ label }: { label: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
      <ActivityIndicator color={C.g} />
      <Text style={{ fontSize: 14.5, lineHeight: 21, color: C.mut }}>{label}</Text>
    </View>
  )
}

/** A tappable row — the phone's whole navigation vocabulary, near enough. */
export function Pick({
  head,
  sub,
  onPress,
  tone = 'plain',
}: {
  head: string
  sub?: string
  onPress: () => void
  tone?: 'plain' | 'green' | 'ochre' | 'clay'
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.card, TONES[tone], s.pick, pressed && { opacity: 0.85 }]}
    >
      <View style={{ flex: 1 }}>
        <Text style={s.pickHead}>{head}</Text>
        {sub ? <Text style={s.pickSub}>{sub}</Text> : null}
      </View>
      <Text style={{ color: C.faint, fontSize: 20 }}>›</Text>
    </Pressable>
  )
}

/** Key on the left, value on the right — the card, the ledger, the summary. */
export function RecordRow({ k, v, last }: { k: string; v: string; last?: boolean }) {
  return (
    <View style={[s.recordRow, last && { borderBottomWidth: 0 }]}>
      <Text style={s.recordKey}>{k}</Text>
      <Text style={s.recordValue}>{v}</Text>
    </View>
  )
}

/**
 * The language picker, written once.
 *
 * Join and More each carried an identical copy — same row, same pill, same
 * selected state. One copy now; both screens render it.
 */
export function LangPicker({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  return (
    <View style={s.langs}>
      {LANGS.map(([code, name]) => {
        const on = lang === code
        return (
          <Text
            key={code}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => setLang(code as Lang)}
            style={[s.lang, on && { borderColor: C.g, backgroundColor: C.gTint, color: C.gd }]}
          >
            {name}
          </Text>
        )
      })}
    </View>
  )
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.surface },
  title: { fontSize: 25, fontWeight: '700', letterSpacing: -0.5, color: C.ink },
  sub: { fontSize: 14.5, lineHeight: 21, color: C.mut, marginTop: 6 },
  kicker: {
    fontSize: 10, fontWeight: '700', letterSpacing: 1.3, color: C.faint, marginTop: 22,
    textTransform: 'uppercase',
  },
  card: { borderWidth: 1, borderRadius: 12, padding: 16, marginTop: 10 },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: TAP + 16 },
  pickHead: { fontSize: 16, fontWeight: '600', color: C.ink },
  pickSub: { fontSize: 13, lineHeight: 19, color: C.mut, marginTop: 2 },
  button: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9,
    // The primary size: 48px, matching the web's btn-lg. Compact actions
    // (secondary "Remove", "Add a paper") override this to 44px at the call
    // site — the same 48 / 44 split as the web scale. Full-width by default:
    // on a phone a single primary action spans the screen, which is the one
    // place the web scale allows a full-width button.
    minHeight: 48, borderRadius: 11, paddingHorizontal: 20,
  },
  buttonLabel: { fontSize: 16, fontWeight: '600' },
  recordRow: {
    flexDirection: 'row', justifyContent: 'space-between', gap: 14,
    paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: ROW_LINE,
  },
  recordKey: { fontSize: 13.5, color: C.mut, flexShrink: 1 },
  recordValue: { fontSize: 14.5, fontWeight: '600', color: C.ink, textAlign: 'right', flexShrink: 1 },
  tableRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: ROW_LINE,
  },
  tableHead: {
    flexDirection: 'row', gap: 12, paddingTop: 10, paddingBottom: 8,
    borderBottomWidth: 1, borderBottomColor: ROW_LINE,
  },
  tableHeadLabel: {
    fontSize: 10, fontWeight: '700', letterSpacing: 1.2, color: C.faint,
    textTransform: 'uppercase',
  },
  input: {
    borderWidth: 1, borderColor: C.line3, borderRadius: 9, backgroundColor: C.surface,
    minHeight: 52, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, color: C.ink,
  },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: C.mut, marginBottom: 6 },
  langs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  lang: {
    minHeight: 44, paddingHorizontal: 16, paddingVertical: 11,
    borderWidth: 1.5, borderColor: C.line3, borderRadius: 10,
    backgroundColor: C.white, color: C.ink, fontSize: 15, fontWeight: '600',
    overflow: 'hidden',
  },
  badge: {
    position: 'absolute', bottom: 12, alignSelf: 'center', zIndex: 50,
    backgroundColor: C.ochreBg, borderWidth: 1, borderColor: C.ochreBorder,
    borderRadius: 99, paddingHorizontal: 13, paddingVertical: 6,
  },
  badgeText: { fontSize: 11.5, fontWeight: '600', color: C.ochreInk },
})
