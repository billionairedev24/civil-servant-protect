import { Fragment, useState, type CSSProperties } from 'react'
import {
  flexRender,
  getCoreRowModel,
  getExpandedRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type ExpandedState,
  type SortingState,
  type Table,
  type VisibilityState,
} from '@tanstack/react-table'
import { fill, useT } from '../i18n'
import { Icon } from './Icon'
import { Pagination } from './Pagination'
import { C } from '../theme/tokens'

/**
 * The one TanStack table shell the console screens share.
 *
 * Toolbar (global search + whatever filter controls the caller passes +
 * column show/hide + an always-visible page-size selector), sortable
 * headers with a visible direction, expandable rows, and real pagination
 * through the shared Pagination bar — only the current page of rows ever
 * renders. The data fetch stays with the caller: this shell owns table
 * state only, so a server-paged API can take over later by swapping the
 * row model, without the screens changing.
 *
 * Column defs may carry `meta: { align: 'right' }` for numeric columns.
 */
export function DataTable<TData>({
  columns,
  data,
  getRowId,
  getSearchText,
  searchPlaceholder,
  searchAriaLabel,
  filterControls,
  alwaysVisibleColumns = [],
  columnsLabel,
  columnsAriaLabel,
  noMatchLabel,
  clearFiltersLabel,
  sortByTemplate,
  sortedAscLabel,
  sortedDescLabel,
  expanded,
  onExpandedChange,
  renderExpanded,
  defaultPageSize = 10,
  pageSizeOptions = [10, 25, 50],
  noun,
  initialSorting = [],
}: {
  columns: ColumnDef<TData, unknown>[]
  data: TData[]
  getRowId?: (row: TData) => string
  /** The text the global search matches against, per row. */
  getSearchText: (row: TData) => string
  searchPlaceholder: string
  searchAriaLabel: string
  /** Extra filter controls in the toolbar; receives the table instance so a
      control can read and set its column's filter value. */
  filterControls?: (table: Table<TData>) => React.ReactNode
  /** Column ids that must always stay visible (never listed in the menu). */
  alwaysVisibleColumns?: string[]
  columnsLabel: string
  columnsAriaLabel: string
  noMatchLabel: string
  clearFiltersLabel: string
  sortByTemplate: string
  sortedAscLabel: string
  sortedDescLabel: string
  /** Controlled expanded state; when omitted the shell owns it. */
  expanded?: ExpandedState
  onExpandedChange?: (next: ExpandedState) => void
  /** The detail rendered under an expanded row, spanning the table width. */
  renderExpanded?: (row: TData) => React.ReactNode
  defaultPageSize?: number
  pageSizeOptions?: number[]
  /** The Pagination noun code ("months", "cases", ...). */
  noun: string
  initialSorting?: SortingState
}) {
  const t = useT()
  const [sorting, setSorting] = useState<SortingState>(initialSorting)
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([])
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({})
  const [globalFilter, setGlobalFilter] = useState('')
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: defaultPageSize })
  const [internalExpanded, setInternalExpanded] = useState<ExpandedState>({})
  const [columnsOpen, setColumnsOpen] = useState(false)

  const table = useReactTable({
    data,
    columns,
    getRowId,
    state: {
      sorting,
      columnFilters,
      columnVisibility,
      globalFilter,
      pagination,
      expanded: expanded ?? internalExpanded,
    },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onGlobalFilterChange: setGlobalFilter,
    onPaginationChange: setPagination,
    onExpandedChange: (updater) => {
      const current = expanded ?? internalExpanded
      const next = typeof updater === 'function' ? updater(current) : updater
      if (onExpandedChange) onExpandedChange(next)
      else setInternalExpanded(next)
    },
    globalFilterFn: (row, _columnId, filterValue) =>
      getSearchText(row.original).toLowerCase().includes(String(filterValue).toLowerCase()),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
  })

  const visibleColumns = table.getVisibleLeafColumns()
  const hideableColumns = table
    .getAllLeafColumns()
    .filter((c) => c.getCanHide() && !alwaysVisibleColumns.includes(c.id))
  const totalFiltered = table.getFilteredRowModel().rows.length
  const filtersActive = globalFilter !== '' || columnFilters.length > 0
  const clearFilters = () => {
    setGlobalFilter('')
    setColumnFilters([])
  }

  // The page-size selector lives in the toolbar so it is always visible —
  // Pagination hides its own selector when the total is ten or fewer.
  const pageSizeSelect = (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: C.mut, whiteSpace: 'nowrap' }}>
      {t.con_pag_per_page}
      <select
        aria-label={t.con_pag_rows_aria}
        value={pagination.pageSize}
        onChange={(e) => table.setPageSize(Number(e.target.value))}
        style={{
          padding: '5px 8px', borderRadius: 7, border: `1px solid ${C.line3}`,
          background: C.white, fontSize: 12, color: C.ink, fontFamily: 'inherit',
        }}
      >
        {pageSizeOptions.map((s) => (
          <option key={s} value={s}>{s}</option>
        ))}
      </select>
    </label>
  )

  return (
    <div style={{ marginTop: 12 }}>
      {/* Toolbar: search, per-column filters, column show/hide, page size. */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: 7, flex: 1, minWidth: 200,
            border: `1px solid ${C.line3}`, borderRadius: 9, background: C.white, padding: '0 10px',
          }}
        >
          <Icon name="ph ph-magnifying-glass" size={15} color={C.faint} />
          <input
            type="search"
            aria-label={searchAriaLabel}
            placeholder={searchPlaceholder}
            value={globalFilter}
            onChange={(e) => setGlobalFilter(e.target.value)}
            style={{ flex: 1, minWidth: 0, border: 0, background: 'transparent', fontSize: 13.5, color: C.ink, outline: 'none', height: 36 }}
          />
        </div>
        {filterControls?.(table)}
        {hideableColumns.length > 0 && (
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              aria-label={columnsAriaLabel}
              aria-expanded={columnsOpen}
              onClick={() => setColumnsOpen((o) => !o)}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 6, height: 36, padding: '0 12px',
                borderRadius: 8, border: `1px solid ${C.line3}`, background: C.white,
                color: C.ink, fontSize: 12.5, fontWeight: 600, cursor: 'pointer',
              }}
            >
              <Icon name="ph ph-columns" size={15} />
              {columnsLabel}
            </button>
            {columnsOpen && (
              <>
                <div aria-hidden="true" onClick={() => setColumnsOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
                <div
                  role="menu"
                  style={{
                    position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 41,
                    minWidth: 190, padding: 6, borderRadius: 10, border: `1px solid ${C.line}`,
                    background: C.white, boxShadow: '0 10px 30px rgba(20, 24, 27, .14)',
                  }}
                >
                  {hideableColumns.map((column) => (
                    <label
                      key={column.id}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 8, padding: '7px 9px',
                        borderRadius: 7, fontSize: 13, color: C.ink, cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={column.getIsVisible()}
                        onChange={(e) => column.toggleVisibility(e.target.checked)}
                      />
                      {typeof column.columnDef.header === 'string'
                        ? column.columnDef.header
                        : column.id}
                    </label>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        {pageSizeSelect}
      </div>

      <div style={{ overflowX: 'auto', marginTop: 10 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5 }}>
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const align = (header.column.columnDef.meta as { align?: string } | undefined)?.align
                  const sorted = header.column.getIsSorted()
                  const canSort = header.column.getCanSort()
                  return (
                    <th
                      key={header.id}
                      aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
                      style={{
                        textAlign: align === 'right' ? 'right' : 'left',
                        padding: '8px 10px', borderBottom: `1.5px solid ${C.line}`,
                        fontSize: 11, letterSpacing: '.07em', textTransform: 'uppercase',
                        color: C.faint, fontWeight: 700, whiteSpace: 'nowrap',
                      }}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          aria-label={
                            fill(sortByTemplate, { column: String(header.column.columnDef.header ?? header.id) })
                            + (sorted === 'asc' ? ` — ${sortedAscLabel}` : sorted === 'desc' ? ` — ${sortedDescLabel}` : '')
                          }
                          style={{
                            display: 'inline-flex', alignItems: 'center', gap: 4,
                            background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                            fontSize: 11, letterSpacing: '.07em', textTransform: 'uppercase',
                            color: sorted ? C.gd : C.faint, fontWeight: 700, fontFamily: 'inherit',
                          }}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          <Icon
                            name={sorted === 'asc' ? 'ph ph-caret-up' : sorted === 'desc' ? 'ph ph-caret-down' : 'ph ph-caret-up-down'}
                            size={13}
                            color={sorted ? C.gd : C.ghost2}
                          />
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </th>
                  )
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => {
              const expandedRow = renderExpanded && row.getIsExpanded()
              return (
                <Fragment key={row.id}>
                  <tr
                    onClick={renderExpanded ? row.getToggleExpandedHandler() : undefined}
                    aria-expanded={renderExpanded ? row.getIsExpanded() : undefined}
                    style={{
                      borderBottom: `1px solid ${C.line7}`,
                      cursor: renderExpanded ? 'pointer' : undefined,
                      background: row.getIsExpanded() ? C.gTint : undefined,
                    }}
                  >
                    {row.getVisibleCells().map((cell) => {
                      const align = (cell.column.columnDef.meta as { align?: string } | undefined)?.align
                      return (
                        <td
                          key={cell.id}
                          style={{ padding: '10px', verticalAlign: 'top', textAlign: align === 'right' ? 'right' : 'left' }}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      )
                    })}
                  </tr>
                  {expandedRow && (
                    <tr style={{ borderBottom: `1px solid ${C.line7}` }}>
                      <td colSpan={visibleColumns.length} style={{ padding: '4px 10px 14px' }}>
                        {renderExpanded(row.original)}
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>

      {table.getRowModel().rows.length === 0 && (
        <div style={{ padding: '16px 4px 4px' }}>
          <div style={{ fontSize: 13.5, lineHeight: 1.55, color: C.mut }}>{noMatchLabel}</div>
          {filtersActive && (
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              style={{ height: 36, gap: 7, marginTop: 10 }}
              onClick={clearFilters}
            >
              {clearFiltersLabel}
            </button>
          )}
        </div>
      )}

      {totalFiltered > 0 && (
        <Pagination
          page={table.getState().pagination.pageIndex}
          pageSize={table.getState().pagination.pageSize}
          total={totalFiltered}
          onPageChange={(p) => table.setPageIndex(p)}
          noun={noun}
        />
      )}
    </div>
  )
}

/** The shared select style for a table's per-column filter controls. */
export function tableFilterSelectStyle(): CSSProperties {
  return {
    padding: '7px 9px', borderRadius: 8, border: `1px solid ${C.line3}`,
    background: C.white, fontSize: 12.5, color: C.ink, fontFamily: 'inherit', height: 36,
  }
}

export type { Table }
