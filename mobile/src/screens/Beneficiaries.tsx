import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useBeneficiaries, useConfirmBeneficiaries, useReplaceBeneficiaries } from '../../../src/api/queries'
import { useLive } from '../../../src/api/live'
import { dayFirst, titleCase } from '../../../src/api/format'
import { C } from '../../../src/theme/tokens'
import { fill, useT } from '../../../src/i18n'
import { Loading, Button, Card, Input, Kicker, Screen, Sub, Table, TableHeader, TableRow, Title } from '../ui'

/**
 * Who gets paid, and in what proportion.
 *
 * The one screen where being wrong costs a family everything and nobody finds
 * out until it is too late to fix. So it does three things carefully: it shows
 * the shares as they stand, it refuses to save a set that does not add to 100,
 * and it records a confirmation with a date — which is the thing an insurer
 * asks for before paying out on a record nobody has looked at in six years.
 */
export function BeneficiariesScreen() {
  const t = useT()
  const { data: set, failed } = useLive(useBeneficiaries())
  const replace = useReplaceBeneficiaries()
  const confirm = useConfirmBeneficiaries()

  /** Edits held locally until saved; `null` means "showing what the server has". */
  const [draft, setDraft] = useState<{ id: string; name: string; relation: string; msisdn: string | null; sharePct: number }[] | null>(null)
  if (!set) {
    return (
      <Screen>
        <Title>{t.benes_title}</Title>
        {failed ? <Sub>{fill(t.sh_notlive_template, { what: t.sh_notlive_what_named })}</Sub> : <Loading label={t.loading} />}
      </Screen>
    )
  }
  const people = draft ?? set.people

  const total = people.reduce((sum, person) => sum + person.sharePct, 0)
  const balanced = total === 100

  /*
   * Named, and holding nothing.
   *
   * Shares adding to 100 is not the same as everybody on the list being paid:
   * the seeded member has a son at 0%, which balances perfectly and leaves him
   * with nothing. A member who put him on the list meant something by it, and
   * the arithmetic check alone would have let them confirm it and never know.
   *
   * So this is a hard block now, not a warning: a person with a 0% share is
   * not a beneficiary, and the save stays disabled until every named person
   * holds at least 1%. The ochre card below says so in words; the server
   * refuses it too.
   */
  const unshared = people.filter((person) => person.sharePct === 0)

  const setShare = (id: string, value: string) => {
    const share = Math.max(0, Math.min(100, Number(value.replace(/\D/g, '')) || 0))
    setDraft(people.map((p) => (p.id === id ? { ...p, sharePct: share } : p)))
  }

  const save = () => {
    if (!draft || !balanced || unshared.length > 0 || replace.isPending) return
    replace.mutate(
      draft.map((p) => ({
        name: p.name,
        relation: p.relation,
        msisdn: p.msisdn ?? undefined,
        sharePct: p.sharePct,
      })),
      { onSuccess: () => setDraft(null) },
    )
  }

  return (
    <Screen>
      <Title>{t.benes_title}</Title>
      <Sub>{t.benes_sub}</Sub>

      {failed && (
        <Card tone="ochre">
          <Text style={s.warn}>
            {fill(t.sh_notlive_template, { what: t.sh_notlive_what_list })}
          </Text>
        </Card>
      )}

      {/* One table, one grid: the share column is the same width on every row
          and the header names both columns. The per-person cards let each row
          draw its own box at its own spacing. */}
      <Table>
        <TableHeader left={t.benes_name_label} right={t.benes_share_label} />
        {people.map((person, i) => (
          <TableRow key={person.id} last={i === people.length - 1}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.name}>{person.name}</Text>
              <Text style={s.meta}>
                {titleCase(person.relation)}
                {person.msisdn ? ` · ${person.msisdn}` : ` · ${t.benes_no_number}`}
              </Text>
            </View>
            <View style={s.shareBox}>
              <Input
                style={s.share}
                value={String(person.sharePct)}
                onChangeText={(v) => setShare(person.id, v)}
                keyboardType="number-pad"
                maxLength={3}
                accessibilityLabel={fill(t.benes_share_of, { name: person.name })}
              />
              <Text style={s.pct}>%</Text>
            </View>
          </TableRow>
        ))}
      </Table>

      {/* The arithmetic, stated rather than silently corrected. A set that does
          not add to 100 is a set the server refuses, and saying so here is the
          difference between a fixable mistake and a rejected save. */}
      <Text style={[s.total, { color: balanced ? C.g : C.clay }]}>
        {balanced ? t.benes_total_ok : fill(t.benes_total_off, { total: String(total) })}
      </Text>

      {unshared.length > 0 && (
        <Card tone="ochre">
          <Text style={s.warn}>
            {unshared.length === 1
              ? fill(t.beneconf_unshared_one, { name: unshared[0].name })
              : fill(t.beneconf_unshared_many, {
                  names: unshared.map((p) => p.name).join(', '),
                })}
          </Text>
        </Card>
      )}

      {draft && (
        <>
          <Button
            label={replace.isPending ? t.benes_saving : t.benes_save}
            onPress={save}
            disabled={!balanced || unshared.length > 0}
            busy={replace.isPending}
            style={{ marginTop: 14 }}
          />
          <Button label={t.benes_undo} kind="quiet" onPress={() => setDraft(null)} style={{ marginTop: 4 }} />
        </>
      )}

      {replace.isError && (
        <Card tone="clay">
          <Text style={s.warnClay}>
            {replace.error instanceof Error ? replace.error.message : t.benes_refused}
          </Text>
        </Card>
      )}

      {!draft && (
        <>
          <Kicker>{t.beneconf_badge}</Kicker>
          <Card tone={set.lastConfirmedAt ? 'green' : 'ochre'}>
            <Text style={s.confirmHead}>
              {set.lastConfirmedAt
                ? fill(t.ph_benes_last_confirmed, { date: dayFirst(set.lastConfirmedAt) })
                : t.beneconf_title}
            </Text>
            <Text style={s.confirmBody}>{t.beneconf_ignore_body}</Text>
            <Button
              label={confirm.isSuccess ? t.ph_benes_confirmed : t.beneconf_yes}
              kind="secondary"
              onPress={() => !confirm.isPending && confirm.mutate()}
              busy={confirm.isPending}
              disabled={confirm.isSuccess}
              style={{ marginTop: 14 }}
            />
          </Card>
          <Sub>{t.beneconf_footnote}</Sub>
        </>
      )}

      {/* Adding and removing people lives on the web app, where there is room
          to show the record — it is built there now, not "for now". Changing
          a share is safe on a small screen; retyping a name and a relation on
          one is how a beneficiary ends up recorded as "Emek". */}
      <Sub>{t.ph_benes_web_note}</Sub>
    </Screen>
  )
}

const s = StyleSheet.create({
  name: { fontSize: 16, fontWeight: '600', color: C.ink },
  meta: { fontSize: 13, color: C.mut, marginTop: 2 },
  shareBox: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  // Only what differs from the shared input: a compact, centred, bold figure.
  // The box — border, radius, background — is the shared Input's.
  share: { minWidth: 58, minHeight: 44, textAlign: 'center', fontSize: 18, fontWeight: '700' },
  pct: { fontSize: 15, color: C.mut },
  total: { fontSize: 14, fontWeight: '600', marginTop: 12 },
  warn: { color: C.ochreInk, fontSize: 13.5, lineHeight: 20 },
  warnClay: { color: C.clayInk, fontSize: 13.5, lineHeight: 20 },
  confirmHead: { fontSize: 15.5, fontWeight: '600', color: C.ink },
  confirmBody: { fontSize: 13, lineHeight: 19, color: C.mut, marginTop: 4 },
})
