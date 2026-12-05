import { fill, useT } from '../i18n'
import { Icon } from './Icon'
import { Mono } from './primitives'
import { C } from '../theme/tokens'

/**
 * Clean, responsive pagination bar with range summary, page size picker (optional),
 * and numbered page buttons.
 */
export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  noun = 'records',
}: {
  /** 0-indexed page number. */
  page: number
  pageSize: number
  total: number
  onPageChange: (nextPage: number) => void
  onPageSizeChange?: (nextSize: number) => void
  noun?: string
}) {
  const t = useT()
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const safePage = Math.min(Math.max(0, page), totalPages - 1)
  const start = total === 0 ? 0 : safePage * pageSize + 1
  const end = Math.min(total, (safePage + 1) * pageSize)

  /** The noun as the reader sees it — the prop is a code, not a word. */
  const nounLabel =
    noun === 'exceptions' ? t.con_att_noun_exception_many
    : noun === 'members' ? t.con_sched_latest_members
    : noun === 'cases' ? t.con_pag_cases
    : noun === 'payments' ? t.con_pag_payments
    : noun === 'months' ? t.con_pag_months
    : t.con_pag_records

  const pageNumbers = (): (number | 'ellipsis')[] => {
    if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i)
    const nums: (number | 'ellipsis')[] = [0]
    if (safePage > 2) nums.push('ellipsis')
    for (let i = Math.max(1, safePage - 1); i <= Math.min(totalPages - 2, safePage + 1); i++) {
      nums.push(i)
    }
    if (safePage < totalPages - 3) nums.push('ellipsis')
    nums.push(totalPages - 1)
    return nums
  }

  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 12,
        flexWrap: 'wrap',
        marginTop: 14,
        paddingTop: 12,
        borderTop: `1px solid ${C.line7}`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <Mono size={12} color={C.mut}>
          {total === 0
            ? fill(t.con_pag_none, { noun: nounLabel })
            : fill(t.con_pag_showing, {
                start: start.toLocaleString('en-NG'),
                end: end.toLocaleString('en-NG'),
                total: total.toLocaleString('en-NG'),
                noun: nounLabel,
              })}
        </Mono>
        {onPageSizeChange && total > 10 && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: C.mut }}>
            {t.con_pag_per_page}
            <select
              aria-label={t.con_pag_rows_aria}
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              style={{
                padding: '5px 8px',
                borderRadius: 7,
                border: `1px solid ${C.line3}`,
                background: C.white,
                fontSize: 12,
                color: C.ink,
                fontFamily: 'inherit',
              }}
            >
              {[10, 15, 25, 50].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      {totalPages > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          <button
            type="button"
            aria-label={t.con_pag_prev_aria}
            disabled={safePage === 0}
            onClick={() => onPageChange(safePage - 1)}
            style={navBtn(safePage === 0)}
          >
            <Icon name="ph ph-caret-left" size={14} />
            {t.con_pag_prev}
          </button>

          {pageNumbers().map((n, i) =>
            n === 'ellipsis' ? (
              <span key={`e-${i}`} style={{ padding: '0 4px', color: C.faint, fontSize: 12 }}>
                …
              </span>
            ) : (
              <button
                key={n}
                type="button"
                aria-label={fill(t.con_pag_page_aria, { n: String(n + 1) })}
                aria-current={n === safePage ? 'page' : undefined}
                onClick={() => onPageChange(n)}
                style={{
                  minWidth: 34,
                  height: 34,
                  padding: '0 8px',
                  borderRadius: 8,
                  border: `1.5px solid ${n === safePage ? C.g : C.line}`,
                  background: n === safePage ? C.gTint : C.white,
                  color: n === safePage ? C.gd : C.ink,
                  fontSize: 12.5,
                  fontWeight: n === safePage ? 700 : 500,
                  cursor: 'pointer',
                }}
              >
                {n + 1}
              </button>
            ),
          )}

          <button
            type="button"
            aria-label={t.con_pag_next_aria}
            disabled={safePage >= totalPages - 1}
            onClick={() => onPageChange(safePage + 1)}
            style={navBtn(safePage >= totalPages - 1)}
          >
            {t.con_pag_next}
            <Icon name="ph ph-caret-right" size={14} />
          </button>
        </div>
      )}
    </div>
  )
}

function navBtn(disabled: boolean): React.CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    height: 34,
    padding: '0 10px',
    borderRadius: 8,
    border: `1px solid ${C.line}`,
    background: C.white,
    color: disabled ? C.ghost2 : C.ink,
    fontSize: 12.5,
    fontWeight: 600,
    cursor: disabled ? 'not-allowed' : 'pointer',
  }
}
