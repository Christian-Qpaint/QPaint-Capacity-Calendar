import { Fragment, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import * as XLSX from 'xlsx'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Card } from '@/components/ui/card'
import { CardInfo, InfoSection } from '@/components/CardInfo'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { usePersistedState } from '@/hooks/usePersistedState'
import { api } from '@/lib/apiClient'
import { formatCurrency } from '@/lib/formulas'
import { cn } from '@/lib/utils'
import { buildAgedPayablesWorkbook, parseAgedPayablesFile, type ParsedAgedPayablesLine } from '@/lib/agedPayablesParser'
import {
  addDays,
  addMonths,
  formatDateRange,
  formatFullDate,
  formatMonthAbbr,
  formatMonthLabel,
  formatMonthRangeLabel,
  formatYearLabel,
  monthEnd,
  monthStart,
  toDate,
  toIsoDate,
  weekEnd,
  weekStart,
  yearEnd,
  yearStart,
} from '@/lib/schedule'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  ChevronLeft,
  ChevronRight,
  FileDown,
  HandCoins,
  Info,
  Receipt,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
} from 'lucide-react'

// Mock data only — this page previews the layout Tas asked for (3 headline cards + a detail
// table of who/how much/when) ahead of the real Xero integration. Once that's wired up, this
// whole file's data source changes to a live fetch; the layout below is meant to be the real one,
// not a throwaway sketch.
type EntryType = 'Receivable' | 'Payable'

interface FinanceEntry {
  id: string
  type: EntryType
  who: string
  amount: number
  when: string // ISO date
}

// Payables now come from real imported Aged Payables reports (see below) — only Receivable mock
// entries remain here, since Receivables aren't wired to a real source yet.
const MOCK_ENTRIES: FinanceEntry[] = [
  { id: '1', type: 'Receivable', who: 'Wightman Properties', amount: 12480, when: '2026-09-18' },
  { id: '2', type: 'Receivable', who: 'Department of Housing and Public Works', amount: 34290, when: '2026-09-15' },
  { id: '3', type: 'Receivable', who: 'Scott Rickard', amount: 8950, when: '2026-09-12' },
  { id: '4', type: 'Receivable', who: 'QBUILD SEQ MRC', amount: 21760, when: '2026-09-08' },
  { id: '5', type: 'Receivable', who: 'Aussie Residential Group Pty Ltd', amount: 15600, when: '2026-08-29' },
  { id: '6', type: 'Receivable', who: 'Civium Strata', amount: 9870, when: '2026-08-22' },
]

interface AgedPayablesReport {
  id: string
  asAtDate: string
  grandTotal: number
  importedAt: string
}

interface AgedPayablesLine extends ParsedAgedPayablesLine {
  id: string
}

const AGED_OLDER_LABEL = 'Older'

// Not derived from the entries above — real Gross Profit comes from Xero's P&L (revenue minus
// cost of goods sold) for whatever period is selected, not from timing which invoices happen to
// be outstanding right now. Modeled as a flat monthly rate scaled by the selected window's length
// purely so the KPI card has something period-shaped to show; the real integration will fetch the
// actual P&L figure for the window instead of computing it.
const MOCK_MONTHLY_GROSS_PROFIT = 96230.5

function formatWhen(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })
}

type Period = 'day' | 'week' | 'month' | '3months' | '6months' | 'year'

const PERIOD_OPTIONS: { value: Period; label: string }[] = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: '3months', label: '3 Months' },
  { value: '6months', label: '6 Months' },
  { value: 'year', label: 'Year' },
]

function getRange(period: Period, anchor: Date): { start: Date; end: Date; label: string } {
  switch (period) {
    case 'day':
      return { start: anchor, end: anchor, label: formatFullDate(anchor) }
    case 'week': {
      const start = weekStart(anchor)
      const end = weekEnd(start)
      return { start, end, label: `Week of ${formatDateRange(start, end)}` }
    }
    case 'month': {
      const start = monthStart(anchor)
      const end = monthEnd(anchor)
      return { start, end, label: formatMonthLabel(start) }
    }
    case '3months': {
      const start = monthStart(addMonths(anchor, -2))
      const end = monthEnd(anchor)
      return { start, end, label: formatMonthRangeLabel(start, end) }
    }
    case '6months': {
      const start = monthStart(addMonths(anchor, -5))
      const end = monthEnd(anchor)
      return { start, end, label: formatMonthRangeLabel(start, end) }
    }
    case 'year': {
      const start = yearStart(anchor)
      const end = yearEnd(anchor)
      return { start, end, label: formatYearLabel(start) }
    }
  }
}

function stepAnchor(period: Period, anchor: Date, dir: 1 | -1): Date {
  switch (period) {
    case 'day':
      return addDays(anchor, dir)
    case 'week':
      return addDays(anchor, dir * 7)
    case 'month':
      return addMonths(anchor, dir)
    case '3months':
      return addMonths(anchor, dir * 3)
    case '6months':
      return addMonths(anchor, dir * 6)
    case 'year':
      return addMonths(anchor, dir * 12)
  }
}

// How many months the selected window roughly spans, used only to scale the mock Gross Profit
// rate above — the real integration will fetch the actual figure for the window instead.
function monthsInPeriod(period: Period): number {
  switch (period) {
    case 'day':
      return 1 / 30
    case 'week':
      return 7 / 30
    case 'month':
      return 1
    case '3months':
      return 3
    case '6months':
      return 6
    case 'year':
      return 12
  }
}

type SortKey = 'type' | 'who' | 'amount' | 'when'
type SortDirection = 'asc' | 'desc'

// Full, static class strings per tone — Tailwind's build-time scanner only picks up literal
// class names, so a template-literal like `bg-${tone}-bg` would silently compile to no styling
// at all (the class exists in the DOM but never makes it into the generated CSS).
const KPI_TONE_STYLES: Record<'info' | 'warning' | 'success' | 'danger', string> = {
  info: 'bg-info-bg text-info',
  warning: 'bg-warning-bg text-warning',
  success: 'bg-success-bg text-success',
  danger: 'bg-danger-bg text-danger',
}

const TYPE_BADGE_STYLES: Record<EntryType, string> = {
  Receivable: 'bg-info-bg text-info',
  Payable: 'bg-danger-bg text-danger',
}

function KpiCard({
  label,
  value,
  icon: Icon,
  tone,
  hint,
  info,
}: {
  label: string
  value: string
  icon: ComponentType<{ className?: string }>
  tone: keyof typeof KPI_TONE_STYLES
  hint?: string
  /** Plain-English explanation shown from the (i) button. */
  info: ReactNode
}) {
  return (
    <Card className="gap-2 p-4 transition hover:shadow-md">
      <div className="flex items-center gap-2">
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full', KPI_TONE_STYLES[tone])}>
          <Icon className="size-4" />
        </span>
        <p className="text-xs text-muted-foreground">{label}</p>
        <CardInfo title={label}>{info}</CardInfo>
      </div>
      <p className="text-2xl font-semibold tracking-tight">{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </Card>
  )
}

function SortableHead({
  label,
  sortKey,
  sort,
  onSort,
  className,
}: {
  label: string
  sortKey: SortKey
  sort: { key: SortKey; direction: SortDirection }
  onSort: (key: SortKey) => void
  className?: string
}) {
  const active = sort.key === sortKey
  const Icon = active ? (sort.direction === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown
  return (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn('inline-flex items-center gap-1 hover:text-foreground', active && 'text-foreground')}
      >
        {label}
        <Icon className={cn('size-3.5', !active && 'opacity-30')} />
      </button>
    </TableHead>
  )
}

export function FinanceOverview() {
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState<EntryType | 'all'>('all')
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({ key: 'when', direction: 'desc' })
  const [period, setPeriod] = usePersistedState<Period>('qpaint:finance:period', 'month')
  const [anchor, setAnchor] = usePersistedState<Date>('qpaint:finance:anchor', new Date(), {
    serialize: (d) => d.toISOString(),
    deserialize: (s) => new Date(s),
  })

  const [agedReport, setAgedReport] = useState<AgedPayablesReport | null>(null)
  const [agedLines, setAgedLines] = useState<AgedPayablesLine[]>([])
  const [agedLoaded, setAgedLoaded] = useState(false)
  const [agedImporting, setAgedImporting] = useState(false)
  const [agedDeleting, setAgedDeleting] = useState(false)
  const [agedConfirmDelete, setAgedConfirmDelete] = useState(false)
  const [agedSearch, setAgedSearch] = useState('')
  const agedFileInputRef = useRef<HTMLInputElement>(null)

  // Real payables data, once imported — read-only fetch on mount; importing/re-importing is the
  // only thing that writes to it (see handleAgedImport below).
  useEffect(() => {
    let cancelled = false
    api
      .get<{ report: AgedPayablesReport | null; lines: AgedPayablesLine[] }>('/api/finance-aged-payables')
      .then((data) => {
        if (cancelled) return
        setAgedReport(data.report)
        setAgedLines(data.lines)
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAgedLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const agedBucketLabels = useMemo(() => {
    if (!agedReport) return ['Current', '1 Month', '2 Months', '3 Months', AGED_OLDER_LABEL]
    const base = toDate(agedReport.asAtDate)
    return [0, 1, 2, 3].map((i) => formatMonthAbbr(addMonths(base, -i))).concat(AGED_OLDER_LABEL)
  }, [agedReport])

  // The number Tas actually needs to react to: how much of the payables total ISN'T in the
  // current-month bucket, i.e. genuinely overdue rather than just recently billed.
  const agedOverdue = useMemo(
    () => agedLines.reduce((sum, l) => sum + l.bucket1 + l.bucket2 + l.bucket3 + l.bucketOlder, 0),
    [agedLines],
  )

  const agedGroups = useMemo(() => {
    const q = agedSearch.trim().toLowerCase()
    const byVendor = new Map<string, AgedPayablesLine[]>()
    for (const line of agedLines) {
      if (q && !line.vendorName.toLowerCase().includes(q) && !(line.invoiceReference ?? '').toLowerCase().includes(q)) continue
      const list = byVendor.get(line.vendorName) ?? []
      list.push(line)
      byVendor.set(line.vendorName, list)
    }
    return [...byVendor.entries()]
      .map(([vendorName, lines]) => {
        const sortedLines = [...lines].sort((a, b) => a.sortOrder - b.sortOrder)
        const subtotal = sortedLines.reduce(
          (acc, l) => ({
            bucket0: acc.bucket0 + l.bucket0,
            bucket1: acc.bucket1 + l.bucket1,
            bucket2: acc.bucket2 + l.bucket2,
            bucket3: acc.bucket3 + l.bucket3,
            bucketOlder: acc.bucketOlder + l.bucketOlder,
            total: acc.total + l.total,
          }),
          { bucket0: 0, bucket1: 0, bucket2: 0, bucket3: 0, bucketOlder: 0, total: 0 },
        )
        return { vendorName, lines: sortedLines, subtotal, firstSortOrder: sortedLines[0]?.sortOrder ?? 0 }
      })
      .sort((a, b) => a.firstSortOrder - b.firstSortOrder)
  }, [agedLines, agedSearch])

  async function handleAgedImportFile(file: File) {
    setAgedImporting(true)
    try {
      const parsed = await parseAgedPayablesFile(file)
      const saved = await api.post<{ report: AgedPayablesReport; lines: AgedPayablesLine[] }>('/api/finance-aged-payables', parsed)
      setAgedReport(saved.report)
      setAgedLines(saved.lines)
      toast.success(`Imported ${saved.lines.length} invoice(s) as at ${formatWhen(saved.report.asAtDate)}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Import failed')
    } finally {
      setAgedImporting(false)
    }
  }

  function handleAgedExport() {
    if (!agedReport) return
    const workbook = buildAgedPayablesWorkbook(agedReport.asAtDate, agedBucketLabels, agedLines)
    XLSX.writeFile(workbook, `aged-payables-detail-${agedReport.asAtDate}.xlsx`)
  }

  async function handleAgedDelete() {
    if (!agedReport) return
    setAgedDeleting(true)
    try {
      await api.delete(`/api/finance-aged-payables?id=${agedReport.id}`)
      setAgedReport(null)
      setAgedLines([])
      toast.success('Aged Payables report deleted')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed')
    } finally {
      setAgedDeleting(false)
    }
  }

  const range = useMemo(() => getRange(period, anchor), [period, anchor])
  const grossProfit = MOCK_MONTHLY_GROSS_PROFIT * monthsInPeriod(period)

  function goPrev() {
    setAnchor((a) => stepAnchor(period, a, -1))
  }
  function goNext() {
    setAnchor((a) => stepAnchor(period, a, 1))
  }
  function goToday() {
    setAnchor(new Date())
  }

  const windowEntries = useMemo(() => {
    const startIso = toIsoDate(range.start)
    const endIso = toIsoDate(range.end)
    return MOCK_ENTRIES.filter((e) => e.when >= startIso && e.when <= endIso)
  }, [range])

  const totals = useMemo(() => {
    const receivables = windowEntries.filter((e) => e.type === 'Receivable').reduce((sum, e) => sum + e.amount, 0)
    const payables = windowEntries.filter((e) => e.type === 'Payable').reduce((sum, e) => sum + e.amount, 0)
    return { receivables, payables }
  }, [windowEntries])

  function toggleSort(key: SortKey) {
    setSort((s) => (s.key === key ? { key, direction: s.direction === 'asc' ? 'desc' : 'asc' } : { key, direction: 'asc' }))
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return windowEntries.filter((e) => {
      if (typeFilter !== 'all' && e.type !== typeFilter) return false
      if (q && !e.who.toLowerCase().includes(q)) return false
      return true
    })
  }, [windowEntries, search, typeFilter])

  const sorted = useMemo(() => {
    const dir = sort.direction === 'asc' ? 1 : -1
    return [...filtered].sort((a, b) => {
      if (sort.key === 'amount') return (a.amount - b.amount) * dir
      if (sort.key === 'when') return a.when.localeCompare(b.when) * dir
      if (sort.key === 'type') return a.type.localeCompare(b.type) * dir
      return a.who.localeCompare(b.who) * dir
    })
  }, [filtered, sort])

  function handleImport() {
    toast.info('Xero import is coming soon — this button is a placeholder for now.')
  }

  function handleExport(format: 'csv' | 'xlsx') {
    const rows = sorted.map((e) => ({ Type: e.type, Who: e.who, 'How much': e.amount, When: formatWhen(e.when) }))
    const sheet = XLSX.utils.json_to_sheet(rows)
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, sheet, 'Finance')
    XLSX.writeFile(workbook, `finance-${toIsoDate(range.start)}-to-${toIsoDate(range.end)}.${format}`, { bookType: format })
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-lg font-medium">Finance</h1>
          <p className="text-sm text-muted-foreground">Receivables, payables, and gross profit — pulled from Xero once connected.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={handleImport}>
            <Upload className="size-4" /> Import
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="outline">
                  <FileDown className="size-4" /> Export
                </Button>
              }
            />
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => handleExport('csv')}>Export as CSV</DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleExport('xlsx')}>Export as Excel (.xlsx)</DropdownMenuItem>
              <DropdownMenuItem onClick={() => window.print()}>Export as PDF</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <Card className="flex items-start gap-2 border-info/30 bg-info-bg/60 p-3 text-xs text-info print:hidden">
        <Info className="size-4 shrink-0" />
        <p>
          Preview with mock data — the layout is real, the numbers aren't. Once the Xero API connection is set up, this page
          switches to live figures automatically.
        </p>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-1">
          <Button size="icon-sm" variant="ghost" onClick={goPrev} aria-label="Previous period">
            <ChevronLeft />
          </Button>
          <span className="min-w-40 text-center text-sm font-medium">{range.label}</span>
          <Button size="icon-sm" variant="ghost" onClick={goNext} aria-label="Next period">
            <ChevronRight />
          </Button>
          <Button size="sm" variant="ghost" onClick={goToday}>
            Today
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border p-0.5">
          {PERIOD_OPTIONS.map((opt) => (
            <Button
              key={opt.value}
              size="sm"
              variant={period === opt.value ? 'secondary' : 'ghost'}
              onClick={() => setPeriod(opt.value)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Receivables"
          value={formatCurrency(totals.receivables)}
          icon={HandCoins}
          tone="info"
          hint={`Owed to you by clients — ${range.label}`}
          info={
            <>
              <InfoSection heading="What it is">
                <p>Money clients owe you for the period shown.</p>
              </InfoSection>
              <InfoSection heading="Where it comes from">
                <p className="text-warning">
                  Right now this is <strong>sample data</strong>, not Xero — the layout is real but these invoices are placeholders. It becomes live once the
                  Xero connection is set up.
                </p>
                <p>It adds up the amounts of receivable entries dated inside the period at the top of the page.</p>
              </InfoSection>
            </>
          }
        />
        <KpiCard
          label="Payables"
          value={formatCurrency(agedReport ? agedReport.grandTotal : totals.payables)}
          icon={Receipt}
          tone="danger"
          hint={agedReport ? `As at ${formatWhen(agedReport.asAtDate)}` : `Owed by you to suppliers — ${range.label}`}
          info={
            <>
              <InfoSection heading="What it is">
                <p>Money you owe suppliers.</p>
              </InfoSection>
              <InfoSection heading="Where it comes from">
                {agedReport ? (
                  <p>
                    The grand total of the <strong>Aged Payables Detail</strong> report imported from Xero, as at <strong>{formatWhen(agedReport.asAtDate)}</strong>.
                    It's a snapshot on that date — it does <em>not</em> change with the period selector.
                  </p>
                ) : (
                  <p className="text-warning">No Aged Payables report has been imported yet, so this shows sample data. Import one below to see the real figure.</p>
                )}
              </InfoSection>
            </>
          }
        />
        <KpiCard
          label="Overdue Payables"
          value={formatCurrency(agedOverdue)}
          icon={AlertTriangle}
          tone={agedOverdue > 0 ? 'danger' : 'success'}
          hint={agedReport ? `Older than ${agedBucketLabels[0]}` : 'Import Aged Payables to see this'}
          info={
            <>
              <InfoSection heading="What it is">
                <p>The part of what you owe suppliers that has been sitting longer than the current month.</p>
              </InfoSection>
              <InfoSection heading="How it's worked out">
                <p>
                  From the imported Aged Payables report: every invoice amount in the <strong>1 month, 2 months, 3 months and older</strong> columns, added
                  together. Only the current month's column is left out, because that's recent billing rather than overdue.
                </p>
                {!agedReport && <p className="text-muted-foreground">Import an Aged Payables report to see this figure.</p>}
              </InfoSection>
            </>
          }
        />
        <KpiCard
          label="Gross Profit"
          value={formatCurrency(grossProfit)}
          icon={grossProfit >= 0 ? TrendingUp : TrendingDown}
          tone={grossProfit >= 0 ? 'success' : 'danger'}
          hint={`${range.label}, from Xero's P&L`}
          info={
            <>
              <InfoSection heading="What it is">
                <p>Sales minus the direct cost of doing the work, for the period shown.</p>
              </InfoSection>
              <InfoSection heading="Where it comes from">
                <p className="text-warning">
                  Right now this is a <strong>placeholder</strong>: a flat monthly amount scaled to the length of the period. It is not your real profit. Once
                  the Xero connection is set up it will show the actual figure from Xero's Profit &amp; Loss report.
                </p>
              </InfoSection>
            </>
          }
        />
      </div>

      <Card className="gap-3 p-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium">Aged Payables Detail</h3>
            <p className="text-xs text-muted-foreground">
              {agedReport
                ? `As at ${formatWhen(agedReport.asAtDate)} · ${agedLines.length} invoice(s) across ${agedGroups.length} supplier(s)`
                : agedLoaded
                  ? 'No report imported yet — import a Xero "Aged Payables Detail" export (.xlsx) to get started.'
                  : 'Loading…'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={agedFileInputRef}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) handleAgedImportFile(file)
                e.target.value = ''
              }}
            />
            <Button variant="outline" onClick={() => agedFileInputRef.current?.click()} disabled={agedImporting}>
              <Upload className={agedImporting ? 'size-4 animate-pulse' : 'size-4'} /> {agedImporting ? 'Importing…' : 'Import'}
            </Button>
            <Button variant="outline" onClick={handleAgedExport} disabled={!agedReport}>
              <FileDown className="size-4" /> Export
            </Button>
            {agedReport && (
              <Button variant="outline" onClick={() => setAgedConfirmDelete(true)} disabled={agedDeleting}>
                <Trash2 className="size-4 text-danger" /> {agedDeleting ? 'Deleting…' : 'Delete'}
              </Button>
            )}
          </div>
        </div>

        {agedReport && (
          <>
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={agedSearch}
                onChange={(e) => setAgedSearch(e.target.value)}
                placeholder="Search supplier or invoice…"
                className="pl-8"
              />
            </div>

            <div className="max-h-[32rem] overflow-y-auto rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Invoice Date</TableHead>
                    <TableHead>Due Date</TableHead>
                    <TableHead>Invoice Reference</TableHead>
                    {agedBucketLabels.map((label) => (
                      <TableHead key={label} className="text-right">
                        {label}
                      </TableHead>
                    ))}
                    <TableHead className="text-right">Total</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {agedGroups.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={9} className="py-8 text-center text-sm text-muted-foreground">
                        No suppliers match your search.
                      </TableCell>
                    </TableRow>
                  )}
                  {agedGroups.map((group) => (
                    <Fragment key={group.vendorName}>
                      <TableRow className="bg-muted/40">
                        <TableCell colSpan={9} className="flex items-center gap-1.5 font-medium">
                          <Building2 className="size-3.5 text-muted-foreground" />
                          {group.vendorName}
                        </TableCell>
                      </TableRow>
                      {group.lines.map((line) => (
                        <TableRow key={line.id}>
                          <TableCell className="text-muted-foreground">{line.invoiceDate ? formatWhen(line.invoiceDate) : '—'}</TableCell>
                          <TableCell className="text-muted-foreground">{line.dueDate ? formatWhen(line.dueDate) : '—'}</TableCell>
                          <TableCell>{line.invoiceReference ?? '—'}</TableCell>
                          <TableCell className="text-right">{line.bucket0 ? formatCurrency(line.bucket0) : '—'}</TableCell>
                          <TableCell className="text-right">{line.bucket1 ? formatCurrency(line.bucket1) : '—'}</TableCell>
                          <TableCell className="text-right">{line.bucket2 ? formatCurrency(line.bucket2) : '—'}</TableCell>
                          <TableCell className="text-right">{line.bucket3 ? formatCurrency(line.bucket3) : '—'}</TableCell>
                          <TableCell className="text-right">{line.bucketOlder ? formatCurrency(line.bucketOlder) : '—'}</TableCell>
                          <TableCell className="text-right font-medium">{formatCurrency(line.total)}</TableCell>
                        </TableRow>
                      ))}
                      <TableRow className="border-b-2 border-border bg-muted/20 text-sm font-medium">
                        <TableCell colSpan={3}>Total {group.vendorName}</TableCell>
                        <TableCell className="text-right">{formatCurrency(group.subtotal.bucket0)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(group.subtotal.bucket1)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(group.subtotal.bucket2)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(group.subtotal.bucket3)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(group.subtotal.bucketOlder)}</TableCell>
                        <TableCell className="text-right">{formatCurrency(group.subtotal.total)}</TableCell>
                      </TableRow>
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </Card>

      <Card className="gap-3 p-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-medium">Detail</h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search who…" className="pl-8" />
            </div>
            <Select value={typeFilter} onValueChange={(v) => v && setTypeFilter(v as EntryType | 'all')}>
              <SelectTrigger size="sm" className="w-36">
                <SelectValue>{(v: unknown) => (v === 'all' ? 'All types' : String(v))}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                <SelectItem value="Receivable">Receivable</SelectItem>
                <SelectItem value="Payable">Payable</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="overflow-hidden rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHead label="Type" sortKey="type" sort={sort} onSort={toggleSort} className="w-32" />
                <SortableHead label="Who" sortKey="who" sort={sort} onSort={toggleSort} />
                <SortableHead label="How much" sortKey="amount" sort={sort} onSort={toggleSort} className="w-36" />
                <SortableHead label="When" sortKey="when" sort={sort} onSort={toggleSort} className="w-36" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-8 text-center text-sm text-muted-foreground">
                    No entries match your search.
                  </TableCell>
                </TableRow>
              )}
              {sorted.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell>
                    <span className={cn('inline-flex items-center rounded-md px-2.5 py-0.5 text-xs font-medium', TYPE_BADGE_STYLES[entry.type])}>
                      {entry.type}
                    </span>
                  </TableCell>
                  <TableCell className="font-medium">{entry.who}</TableCell>
                  <TableCell>{formatCurrency(entry.amount)}</TableCell>
                  <TableCell className="text-muted-foreground">{formatWhen(entry.when)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Card>

      {agedReport && (
        <ConfirmDialog
          open={agedConfirmDelete}
          onOpenChange={setAgedConfirmDelete}
          title="Delete Aged Payables report?"
          description={`This removes all ${agedLines.length} imported invoice(s) as at ${formatWhen(agedReport.asAtDate)} — this can't be undone.`}
          confirmLabel="Delete"
          onConfirm={handleAgedDelete}
        />
      )}
    </div>
  )
}
