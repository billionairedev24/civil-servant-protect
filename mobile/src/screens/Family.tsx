import { StyleSheet, Text, View } from 'react-native'
import { useDependants, useRemoveDependant } from '../../../src/api/queries'
import { useLive } from '../../../src/api/live'
import { dayFirst, titleCase } from '../../../src/api/format'
import { C } from '../../../src/theme/tokens'
import { fill, useT } from '../../../src/i18n'
import { Loading, Button, Card, Kicker, Screen, Sub, Table, TableHeader, TableRow, Title } from '../ui'

/**
 * Who else is on the record.
 *
 * Dependants are people on the record, not priced lines — the family benefit
 * is set by the member's tier, so there is nothing here to add up.
 */
export function FamilyScreen() {
  const t = useT()
  const { data, failed } = useLive(useDependants())
  const remove = useRemoveDependant()

  if (!data) {
    return (
      <Screen>
        <Title>{t.fam_title}</Title>
        {failed ? <Sub>{fill(t.sh_notlive_template, { what: t.sh_notlive_what_family_benefit })}</Sub> : <Loading label={t.loading} />}
      </Screen>
    )
  }
  const covered = data.dependants.filter((d) => d.active)
  const former = data.dependants.filter((d) => !d.active)

  return (
    <Screen>
      <Title>{t.fam_title}</Title>
      <Sub>{t.fam_sub}</Sub>

      {failed && (
        <Card tone="ochre">
          <Text style={s.warn}>
            {fill(t.sh_notlive_template, { what: t.sh_notlive_what_this })}
          </Text>
        </Card>
      )}

      <Kicker>{t.ph_family_covered_kicker}</Kicker>
      {covered.length > 0 && (
        <Table>
          <TableHeader left={t.benes_name_label} />
          {covered.map((person, i) => (
            <TableRow key={person.id} last={i === covered.length - 1}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.name}>{person.name}</Text>
                <Text style={s.meta}>
                  {titleCase(person.relation)} · {t.ph_family_born} {dayFirst(person.dob)}
                </Text>
              </View>
              <Button
                label={t.benes_remove}
                kind="secondary"
                disabled={remove.isPending}
                onPress={() => remove.mutate(person.id)}
                style={{ minHeight: 44, paddingHorizontal: 14 }}
              />
            </TableRow>
          ))}
        </Table>
      )}
      {covered.length === 0 && <Sub>{t.ph_family_nobody}</Sub>}

      {remove.isSuccess && (
        <Card tone="green">
          <Text style={s.ok}>
            {fill(t.ph_family_removed, {
              name: remove.data.name,
              date: dayFirst(remove.data.effectiveFrom),
            })}
          </Text>
        </Card>
      )}

      {remove.isError && (
        <Card tone="clay">
          <Text style={s.warnClay}>
            {remove.error instanceof Error ? remove.error.message : t.benes_refused}
          </Text>
        </Card>
      )}

      {former.length > 0 && (
        <>
          <Kicker>{t.ph_family_former_kicker}</Kicker>
          {/* The rows stay. A dependant who was on the record for three years and
              then taken off is part of this member's history, and deleting the
              row would delete the reason a past benefit case was paid. */}
          <Table style={{ opacity: 0.7 }}>
            {former.map((person, i) => (
              <TableRow key={person.id} last={i === former.length - 1}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={s.name}>{person.name}</Text>
                  <Text style={s.meta}>{titleCase(person.relation)} · {t.ph_family_removed_from}</Text>
                </View>
              </TableRow>
            ))}
          </Table>
        </>
      )}

      <Sub>{t.ph_family_add_web}</Sub>
    </Screen>
  )
}

const s = StyleSheet.create({
  name: { fontSize: 16, fontWeight: '600', color: C.ink },
  meta: { fontSize: 13, color: C.mut, marginTop: 2 },
  ok: { color: C.gd, fontSize: 13.5, lineHeight: 20 },
  warn: { color: C.ochreInk, fontSize: 13.5, lineHeight: 20 },
  warnClay: { color: C.clayInk, fontSize: 13.5, lineHeight: 20 },
})
