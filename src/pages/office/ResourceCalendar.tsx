import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useData } from '@/context/DataContext'
import { useDataAccess } from '@/hooks/useDataAccess'
import { usePersistedState } from '@/hooks/usePersistedState'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { AddEditPhaseDialog, type PhaseDialogState } from '@/components/AddEditPhaseDialog'
import { ColorSwatchInput } from '@/components/ColorSwatchInput'
import { TeamColorDot } from '@/components/TeamColorDot'
import { getTeamColors, getTeamGradient } from '@/lib/teamColors'
import { jobDisplayName } from '@/lib/jobDisplay'
import { formatCurrency, dailyFromMonthly, weeklyFromMonthly } from '@/lib/formulas'
import { cn } from '@/lib/utils'
import {
  addDays,
  addMonths,
  eachDayInRange,
  formatDateRange,
  formatFullDate,
  formatMonthLabel,
  formatMonthRangeLabel,
  formatQuarterLabel,
  formatYearLabel,
  monthEnd,
  monthStart,
  quarterEnd,
  quarterStart,
  countWeekdaysBetween,
  hoursInWindow,
  runsIntoWeekend,
  toDate,
  weekEnd,
  weekStart,
  yearEnd,
  yearStart,
} from '@/lib/schedule'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { CardInfo, InfoSection } from '@/components/CardInfo'
import type { WindowJobShare } from '@/lib/dataAccess'
import {
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  GripVertical,
  ListFilter,
  Target,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
} from 'lucide-react'
import type { ScheduleBlock } from '@/types'

type DragKind = 'move' | 'resize-start' | 'resize-end'

/** Render-driving snapshot of the in-flight drag — mirrors DragMeta but only what the grid needs
 * to compute a live preview position. Kept separate from DragMeta so drag reads/writes to the ref
 * (synchronous, no re-render) don't have to fight React state batching mid-gesture. */
interface DragPreview {
  blockId: string
  kind: DragKind
  originRowIdx: number
  dayDelta: number
  rowDelta: number
  dragging: boolean
}

interface DragMeta extends DragPreview {
  block: ScheduleBlock
  originClientX: number
  originClientY: number
}

type ViewMode = 'day' | 'week' | 'month' | 'rolling3' | 'quarter' | 'year'

const ROW_HEIGHT = 56
const MONTH_BAND_HEIGHT = 24
const DAY_HEADER_HEIGHT = 56
const HEADER_HEIGHT = MONTH_BAND_HEIGHT + DAY_HEADER_HEIGHT
const LABEL_COL_WIDTH = 220
// Quarter/year are deliberately zoomed way out — a bird's-eye view of what's booked, not a
// precise editing surface — so their columns are narrow and the grid just scrolls a long way
// horizontally rather than trying to compress a whole quarter/year to a readable day width.
const DAY_COL_WIDTH: Record<ViewMode, number> = { day: 480, week: 128, month: 60, rolling3: 40, quarter: 32, year: 22 }

// Labels for the capacity summary cards, one per view mode — so "Weekly target" becomes "Yearly
// target" etc. without the numbers ever needing to guess which period they belong to.
const PERIOD_ADJECTIVE: Record<ViewMode, string> = {
  day: 'Daily',
  week: 'Weekly',
  month: 'Monthly',
  rolling3: '3-Month',
  quarter: 'Quarterly',
  year: 'Yearly',
}
const PERIOD_PHRASE: Record<ViewMode, string> = {
  day: 'today',
  week: 'this week',
  month: 'this month',
  rolling3: 'these 3 months',
  quarter: 'this quarter',
  year: 'this year',
}

/** Every calendar month (as {year, month}) that overlaps [start, end] — Month/3 Months/Quarter/Year
 * windows are always whole-month-aligned, so this gives an exact set of monthly targets to sum
 * rather than needing to prorate by day count. */
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function JobShareList({ jobs, limit = 8, showShare = true }: { jobs: WindowJobShare[]; limit?: number; showShare?: boolean }) {
  if (jobs.length === 0) return <p className="text-xs text-muted-foreground">No jobs contribute in this period.</p>
  const shown = jobs.slice(0, limit)
  const rest = jobs.slice(limit)
  return (
    <div className="divide-y divide-border rounded-md border border-border">
      {shown.map((j) => (
        <div key={j.jobId} className="flex items-start justify-between gap-3 px-2.5 py-1.5 text-xs">
          <div className="min-w-0">
            <p className="truncate font-medium" title={j.jobName}>{j.jobName}</p>
            {showShare && j.straddles && j.fullDollars > 0 && (
              <p className="text-muted-foreground">
                {Math.round((j.dollars / j.fullDollars) * 100)}% of {formatCurrency(j.fullDollars)} — rest falls outside this period
              </p>
            )}
            {j.method === 'manual' && <p className="text-muted-foreground">Uses the manual Production % set on the job</p>}
          </div>
          <span className="shrink-0 font-semibold tabular-nums">{formatCurrency(j.dollars)}</span>
        </div>
      ))}
      {rest.length > 0 && (
        <div className="flex justify-between px-2.5 py-1.5 text-xs text-muted-foreground">
          <span>+ {rest.length} more job{rest.length === 1 ? '' : 's'}</span>
          <span className="tabular-nums">{formatCurrency(rest.reduce((a, j) => a + j.dollars, 0))}</span>
        </div>
      )}
    </div>
  )
}

/** Plain-English reason for the ⚠ on a phase bar: it ends on a Saturday/Sunday. Hours are normally
 * spread across Mon–Fri only; a phase that is only on a weekend is counted on the day(s) it covers. */
function weekendWarning(startIso: string, endIso: string, hours: number): string {
  const day = toDate(endIso).toLocaleDateString('en-AU', { weekday: 'long' })
  if (countWeekdaysBetween(startIso, endIso) === 0) {
    return `This phase is only on a ${day}, which isn't a normal working day. Its ${hours} hrs are still counted — on that day — in the totals. Move it to a weekday if that wasn't intended.`
  }
  return `This phase ends on a ${day}. Hours are spread over Mon–Fri only, so the weekend adds none. End it on the Friday to tidy it up.`
}

function monthsOverlapping(start: Date, end: Date): { year: number; month: number }[] {
  const months: { year: number; month: number }[] = []
  const cur = new Date(start.getFullYear(), start.getMonth(), 1)
  const last = new Date(end.getFullYear(), end.getMonth(), 1)
  while (cur <= last) {
    months.push({ year: cur.getFullYear(), month: cur.getMonth() + 1 })
    cur.setMonth(cur.getMonth() + 1)
  }
  return months
}

function toIso(d: Date): string {
  // Format local Y-M-D directly — toISOString() converts to UTC first, which shifts the date
  // by a day in any timezone ahead of UTC.
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

interface Row {
  key: string
  label: string
  indent: boolean
  teamId: string | null
  sectionHeader?: boolean
  /** Which sibling set this row reorders within — a row only ever reorders against another row
   * sharing the exact same key, so dragging never mixes groups. 'qpaint' = every QPaint crew;
   * 'contractor-groups' = the top-level contractor rows; `contractor-teams:<contractorId>` = just
   * the crews inside one specific multi-crew contractor, siblings only with each other. Undefined
   * for section headers, which aren't draggable at all. */
  dragGroup?: string
  /** Which table a drag on this row actually persists to — a QPaint crew or a crew inside a
   * multi-crew contractor both save to teams.displayOrder; a contractor-group row (even the
   * single-crew case, where the row's teamId is set for click-to-add purposes) saves to
   * contractors.displayOrder instead. */
  dragKind?: 'team' | 'contractor'
  /** The id passed to whichever update function dragKind selects. */
  dragId?: string
}

function byDisplayOrder(a: { displayOrder?: number }, b: { displayOrder?: number }): number {
  return (a.displayOrder ?? Number.MAX_SAFE_INTEGER) - (b.displayOrder ?? Number.MAX_SAFE_INTEGER)
}

/** One row in the frozen label column. Only rows with a `dragGroup` (crews, and each contractor
 * group's top row) get a grip handle and actually respond to dragging — useSortable's `disabled`
 * option keeps every other row (section headers, second-level contractor sub-teams) inert without
 * needing a structurally different component for them. */
function SortableLabelRow({
  row,
  color,
  onColorChange,
}: {
  row: Row
  color: string | null
  onColorChange: (color: string) => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.dragId ?? row.key,
    disabled: !row.dragGroup,
  })

  return (
    <div
      ref={setNodeRef}
      style={{ height: ROW_HEIGHT, transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'flex items-center gap-1.5 border-t border-border/60 pr-2 pl-2 text-sm',
        isDragging && 'relative z-30 bg-card shadow-md',
        // Rows with no teamId (section dividers + multi-crew contractor company rows) can't be
        // clicked to add a phase — a muted band across the whole row (label + grid, see the
        // row-background block below) makes that obvious instead of looking just like any other
        // crew row.
        !row.teamId && 'bg-muted/40',
        row.sectionHeader
          ? 'border-t-2 border-t-foreground/20 text-xs font-semibold tracking-wide text-muted-foreground uppercase'
          : row.indent
            ? 'pl-8 text-muted-foreground'
            : row.teamId
              ? 'font-medium'
              : 'font-medium text-muted-foreground',
      )}
    >
      {row.dragGroup ? (
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="cursor-grab touch-none text-muted-foreground/50 hover:text-muted-foreground active:cursor-grabbing"
          aria-label={`Reorder ${row.label}`}
        >
          <GripVertical className="size-3.5" />
        </button>
      ) : (
        <span className="size-3.5 shrink-0" />
      )}
      {!row.sectionHeader && row.teamId && color && (
        <ColorSwatchInput value={color} onChange={onColorChange} title="Change crew color" />
      )}
      <span className="truncate">{row.label}</span>
    </div>
  )
}

export function ResourceCalendar() {
  const { teams, contractors, scheduleBlocks, jobs, monthlyTargets, updateTeam, updateContractor, updateScheduleBlock } = useData()
  const da = useDataAccess()
  const [viewMode, setViewMode] = usePersistedState<ViewMode>('qpaint:calendar:viewMode', 'week')
  const [anchor, setAnchor] = usePersistedState<Date>('qpaint:calendar:anchor', new Date(), {
    serialize: (d) => d.toISOString(),
    deserialize: (s) => new Date(s),
  })
  // 'all' means every team; once the user touches a checkbox it becomes an explicit id list.
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[] | 'all'>('all')
  const [dialogState, setDialogState] = useState<PhaseDialogState>({ open: false, block: null })
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null)
  const dragMetaRef = useRef<DragMeta | null>(null)

  const today = new Date()
  const todayIsoStr = toIso(today)

  const effectiveSelected = selectedTeamIds === 'all' ? teams.map((t) => t.id) : selectedTeamIds

  function toggleTeam(teamId: string) {
    setSelectedTeamIds((prev) => {
      const base = prev === 'all' ? teams.map((t) => t.id) : prev
      return base.includes(teamId) ? base.filter((id) => id !== teamId) : [...base, teamId]
    })
  }

  const days = useMemo(() => {
    if (viewMode === 'day') return [anchor]
    if (viewMode === 'month') return eachDayInRange(monthStart(anchor), monthEnd(anchor))
    // Rolling 3-month carousel: always the anchor month plus the one either side (e.g. looking at
    // Feb shows Jan–Feb–Mar), sliding by a single month at a time — unlike Quarter, which is
    // pinned to calendar-quarter boundaries and jumps by 3 months.
    if (viewMode === 'rolling3') return eachDayInRange(monthStart(addMonths(anchor, -1)), monthEnd(addMonths(anchor, 1)))
    if (viewMode === 'quarter') return eachDayInRange(quarterStart(anchor), quarterEnd(quarterStart(anchor)))
    if (viewMode === 'year') return eachDayInRange(yearStart(anchor), yearEnd(anchor))
    return eachDayInRange(weekStart(anchor), weekEnd(weekStart(anchor)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode, anchor.getTime()])

  // Groups consecutive days sharing a month into one labelled band, so every view (not just the
  // zoomed-out ones) shows which month its columns belong to instead of just a bare day number.
  const monthSegments = useMemo(() => {
    const segments: { label: string; span: number }[] = []
    for (const d of days) {
      const label = d.toLocaleDateString('en-AU', { month: 'long', year: 'numeric' })
      const last = segments[segments.length - 1]
      if (last && last.label === label) last.span += 1
      else segments.push({ label, span: 1 })
    }
    return segments
  }, [days])

  const windowStart = days[0]
  const windowEnd = days[days.length - 1]
  // End-of-day bound for block-overlap comparisons — windowEnd itself is that day's local midnight,
  // which would wrongly exclude blocks starting/ending later that same day (most visible in Day view,
  // where windowStart === windowEnd exactly).
  const windowEndOfDay = new Date(windowEnd.getFullYear(), windowEnd.getMonth(), windowEnd.getDate(), 23, 59, 59, 999)

  // Capacity summary for whatever's currently in view — Day/Week prorate the anchor month's target
  // (same 4.33-weeks-per-month basis as Capacity Board); Month/3 Months/Quarter/Year windows are
  // always whole-month-aligned, so those sum the exact configured target for every month covered.
  const targetInfo = useMemo(() => {
    const monthlyDollars = (year: number, month: number) => monthlyTargets.find((t) => t.year === year && t.month === month)?.targetDollars
    if (viewMode === 'day' || viewMode === 'week') {
      const monthly = monthlyDollars(anchor.getFullYear(), anchor.getMonth() + 1)
      const total = viewMode === 'day' ? dailyFromMonthly(monthly ?? 0) : weeklyFromMonthly(monthly ?? 0)
      return { total, missingMonths: monthly == null ? 1 : 0, totalMonths: 1 }
    }
    const months = monthsOverlapping(windowStart, windowEnd)
    let total = 0
    let missingMonths = 0
    for (const { year, month } of months) {
      const val = monthlyDollars(year, month)
      if (val == null) missingMonths += 1
      else total += val
    }
    return { total, missingMonths, totalMonths: months.length }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode, anchor.getTime(), windowStart, windowEnd, monthlyTargets])

  const scheduledTotal = da.getScheduledDollarsInWindow(windowStart, windowEnd)

  // Actual $ prorated to this window — a job whose blocks span multiple months only contributes
  // the portion of its production attributable to the days actually in view, instead of crediting
  // the job's whole cumulative Actual $ to every month any of its blocks touch (see
  // getActualDollarsInWindow for the previous bug this replaced).
  const actualTotal = da.getActualDollarsInWindow(windowStart, windowEnd)
  // Per-job pieces behind the two totals — only used by the (i) explainers on the cards below.
  const scheduledBreakdown = da.getScheduledBreakdown(windowStart, windowEnd)
  const actualBreakdown = da.getActualBreakdown(windowStart, windowEnd)
  const shownTeamIds = new Set(effectiveSelected)
  const scheduledOnScreen = Object.entries(scheduledBreakdown.byTeam).reduce((sum, [id, v]) => sum + (shownTeamIds.has(id) ? v : 0), 0)
  const crewsFiltered = Math.abs(scheduledOnScreen - scheduledBreakdown.total) > 0.5
  const targetMonthRows = monthsOverlapping(windowStart, windowEnd).map(({ year, month }) => ({
    label: `${MONTH_NAMES[month - 1]} ${year}`,
    dollars: monthlyTargets.find((t) => t.year === year && t.month === month)?.targetDollars,
  }))

  const gap = scheduledTotal - targetInfo.total

  const rows = useMemo<Row[]>(() => {
    const result: Row[] = []
    const qpaintTeams = teams.filter((t) => t.type === 'QPaint' && effectiveSelected.includes(t.id)).sort(byDisplayOrder)
    if (qpaintTeams.length > 0) {
      result.push({ key: 'section-qpaint', label: 'QPaint Teams', indent: false, teamId: null, sectionHeader: true })
      for (const t of qpaintTeams) {
        result.push({ key: t.id, label: t.name, indent: true, teamId: t.id, dragGroup: 'qpaint', dragKind: 'team', dragId: t.id })
      }
    }

    const contractorRows: Row[] = []
    const sortedContractors = [...contractors].sort(byDisplayOrder)
    for (const c of sortedContractors) {
      const cTeams = teams.filter((t) => t.contractorId === c.id && effectiveSelected.includes(t.id)).sort(byDisplayOrder)
      if (cTeams.length === 0) continue
      const allContractorTeams = teams.filter((t) => t.contractorId === c.id)
      if (allContractorTeams.length > 1) {
        contractorRows.push({
          key: c.id,
          label: c.nickname || c.name,
          indent: false,
          teamId: null,
          dragGroup: 'contractor-groups',
          dragKind: 'contractor',
          dragId: c.id,
        })
        // Reorderable among themselves only — this contractor's own crews, never mixed with
        // another contractor's (the `contractor-teams:<id>` key scopes the sibling set).
        for (const t of cTeams) {
          contractorRows.push({
            key: t.id,
            label: t.name,
            indent: true,
            teamId: t.id,
            dragGroup: `contractor-teams:${c.id}`,
            dragKind: 'team',
            dragId: t.id,
          })
        }
      } else {
        contractorRows.push({
          key: cTeams[0].id,
          label: c.nickname || c.name,
          indent: false,
          teamId: cTeams[0].id,
          dragGroup: 'contractor-groups',
          dragKind: 'contractor',
          dragId: c.id,
        })
      }
    }
    if (contractorRows.length > 0) {
      result.push({ key: 'section-contractors', label: 'Contractors', indent: false, teamId: null, sectionHeader: true })
      result.push(...contractorRows)
    }
    return result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teams, contractors, selectedTeamIds])

  // Drag-to-sort for the label column. One shared DndContext + SortableContext covers every
  // sibling group (QPaint crews, the top-level contractor rows, and each multi-crew contractor's
  // own crew list) since dnd-kit doesn't need physically separate containers to track order —
  // handleRowDragEnd itself refuses to reorder across a different dragGroup, so dragging e.g. a
  // crew from one contractor onto another contractor's crew (or into the QPaint list) just snaps
  // back rather than actually moving anything.
  const dragSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const draggableRowIds = useMemo(() => rows.filter((r) => r.dragGroup).map((r) => r.dragId!), [rows])

  async function handleRowDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const activeRow = rows.find((r) => r.dragId === active.id)
    const overRow = rows.find((r) => r.dragId === over.id)
    if (!activeRow?.dragGroup || !overRow?.dragGroup || activeRow.dragGroup !== overRow.dragGroup) return

    const group = activeRow.dragGroup
    const kind = activeRow.dragKind!
    const ids = rows.filter((r) => r.dragGroup === group).map((r) => r.dragId!)
    const oldIndex = ids.indexOf(activeRow.dragId!)
    const newIndex = ids.indexOf(overRow.dragId!)
    if (oldIndex === -1 || newIndex === -1) return
    const reordered = arrayMove(ids, oldIndex, newIndex)

    try {
      await Promise.all(
        reordered.map((id, index) => (kind === 'team' ? updateTeam(id, { displayOrder: index }) : updateContractor(id, { displayOrder: index }))),
      )
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to save the new order')
    }
  }

  function dayColumn(d: Date): number {
    const offset = Math.round((d.getTime() - windowStart.getTime()) / 86400000)
    return offset + 1
  }

  // Frozen header row + label column are separate elements (not CSS `position: sticky` inside the
  // grid) mirrored via scroll position — sticky-in-grid with both a frozen row AND frozen column
  // simultaneously has real rendering glitches in Chromium (stale content bleeding over the frozen
  // panes on scroll). This is the standard, reliable "frozen panes" technique instead.
  const bodyScrollRef = useRef<HTMLDivElement>(null)
  const headerScrollRef = useRef<HTMLDivElement>(null)
  const labelScrollRef = useRef<HTMLDivElement>(null)

  // On the long-scroll views (3 Months/Quarter/Year), the date header only labels each month once
  // at its first column — once you've scrolled past that, there's nothing on screen saying which
  // month you're actually looking at. This tracks scroll position and shows it as a pinned badge.
  const [visibleMonthLabel, setVisibleMonthLabel] = useState('')
  const showVisibleMonthBadge = viewMode === 'rolling3' || viewMode === 'quarter' || viewMode === 'year'

  function updateVisibleMonth(scrollLeft: number) {
    const cw = DAY_COL_WIDTH[viewMode]
    const idx = Math.max(0, Math.min(days.length - 1, Math.floor(scrollLeft / cw)))
    const d = days[idx]
    if (!d) return
    setVisibleMonthLabel(d.toLocaleDateString('en-AU', { month: 'long', year: 'numeric' }))
  }

  useEffect(() => {
    updateVisibleMonth(bodyScrollRef.current?.scrollLeft ?? 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode, days])

  function handleBodyScroll() {
    const body = bodyScrollRef.current
    if (!body) return
    if (headerScrollRef.current) headerScrollRef.current.scrollLeft = body.scrollLeft
    if (labelScrollRef.current) labelScrollRef.current.scrollTop = body.scrollTop
    updateVisibleMonth(body.scrollLeft)
  }

  function goPrev() {
    if (viewMode === 'day') setAnchor((a) => addDays(a, -1))
    else if (viewMode === 'month' || viewMode === 'rolling3') setAnchor((a) => addMonths(a, -1))
    else if (viewMode === 'quarter') setAnchor((a) => addMonths(a, -3))
    else if (viewMode === 'year') setAnchor((a) => addMonths(a, -12))
    else setAnchor((a) => addDays(a, -7))
  }
  function goNext() {
    if (viewMode === 'day') setAnchor((a) => addDays(a, 1))
    else if (viewMode === 'month' || viewMode === 'rolling3') setAnchor((a) => addMonths(a, 1))
    else if (viewMode === 'quarter') setAnchor((a) => addMonths(a, 3))
    else if (viewMode === 'year') setAnchor((a) => addMonths(a, 12))
    else setAnchor((a) => addDays(a, 7))
  }
  function goToday() {
    setAnchor(new Date())
  }
  function jumpMonth(n: number) {
    setAnchor((a) => addMonths(a, n))
  }
  function jumpQuarter(n: number) {
    setAnchor((a) => addMonths(a, n * 3))
  }

  function openCreate(teamId: string, date: Date) {
    setDialogState({ open: true, block: null, defaultTeamId: teamId, defaultDate: toIso(date) })
  }
  function openEdit(block: ScheduleBlock) {
    setDialogState({ open: true, block })
  }

  const DRAG_THRESHOLD_PX = 4

  // Custom pointer-driven drag — no dnd library in this project. A plain click (no movement past
  // the threshold) still opens the edit dialog, exactly like before; movement past the threshold
  // commits a move/resize on pointerup. dragMetaRef is the synchronous source of truth read by the
  // window pointerup listener (a plain DOM callback can't rely on a fresh closure over React state);
  // dragPreview is the state copy that actually drives the live re-render.
  function startDrag(e: React.PointerEvent, block: ScheduleBlock, kind: DragKind, rowIdx: number) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()

    const meta: DragMeta = {
      block,
      blockId: block.id,
      kind,
      originRowIdx: rowIdx,
      originClientX: e.clientX,
      originClientY: e.clientY,
      dayDelta: 0,
      rowDelta: 0,
      dragging: false,
    }
    dragMetaRef.current = meta
    setDragPreview({ blockId: block.id, kind, originRowIdx: rowIdx, dayDelta: 0, rowDelta: 0, dragging: false })

    function onMove(ev: PointerEvent) {
      const cur = dragMetaRef.current
      if (!cur) return
      const dx = ev.clientX - cur.originClientX
      const dy = ev.clientY - cur.originClientY
      const dayDelta = Math.round(dx / colWidth)
      const rowDelta = cur.kind === 'move' ? Math.round(dy / ROW_HEIGHT) : 0
      const dragging = cur.dragging || Math.abs(dx) > DRAG_THRESHOLD_PX || Math.abs(dy) > DRAG_THRESHOLD_PX
      if (cur.dayDelta === dayDelta && cur.rowDelta === rowDelta && cur.dragging === dragging) return
      const next = { ...cur, dayDelta, rowDelta, dragging }
      dragMetaRef.current = next
      setDragPreview({ blockId: next.block.id, kind: next.kind, originRowIdx: next.originRowIdx, dayDelta, rowDelta, dragging })
    }

    async function onUp() {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      const final = dragMetaRef.current
      dragMetaRef.current = null
      setDragPreview(null)
      if (!final) return
      if (!final.dragging) {
        openEdit(final.block)
        return
      }
      if (final.dayDelta === 0 && final.rowDelta === 0) return

      let newStart = final.block.startDate
      let newEnd = final.block.endDate
      let newTeamId = final.block.teamId
      if (final.kind === 'move') {
        newStart = toIso(addDays(toDate(final.block.startDate), final.dayDelta))
        newEnd = toIso(addDays(toDate(final.block.endDate), final.dayDelta))
        if (final.rowDelta !== 0) {
          const targetRow = rows[final.originRowIdx + final.rowDelta]
          if (targetRow?.teamId) newTeamId = targetRow.teamId
        }
      } else if (final.kind === 'resize-start') {
        const candidate = addDays(toDate(final.block.startDate), final.dayDelta)
        if (candidate <= toDate(final.block.endDate)) newStart = toIso(candidate)
      } else {
        const candidate = addDays(toDate(final.block.endDate), final.dayDelta)
        if (candidate >= toDate(final.block.startDate)) newEnd = toIso(candidate)
      }

      if (newStart === final.block.startDate && newEnd === final.block.endDate && newTeamId === final.block.teamId) return
      try {
        await updateScheduleBlock(final.block.id, { startDate: newStart, endDate: newEnd, teamId: newTeamId })
        toast.success('Phase updated — saved')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to save phase move')
      }
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp, { once: true })
  }

  const periodLabel =
    viewMode === 'day'
      ? formatFullDate(anchor)
      : viewMode === 'month'
        ? formatMonthLabel(anchor)
        : viewMode === 'rolling3'
          ? formatMonthRangeLabel(windowStart, windowEnd)
          : viewMode === 'quarter'
            ? formatQuarterLabel(windowStart)
            : viewMode === 'year'
              ? formatYearLabel(windowStart)
              : `Week of ${formatDateRange(windowStart, windowEnd)}`

  const selectedCount = effectiveSelected.length
  const totalCount = teams.length
  const colWidth = DAY_COL_WIDTH[viewMode]

  return (
    // h-full fills whatever height OfficeLayout's `main` gives this page (the remaining viewport
    // below the app header) and flex-col + the calendar's own flex-1 below let it consume exactly
    // whatever's left after the (now compact) header/toolbar/summary rows — the calendar's own
    // internal grid stays the only thing that scrolls, instead of the whole page also scrolling
    // underneath it.
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-medium tracking-tight">Resource Schedule Calendar</h1>
        <div className="flex gap-1.5 rounded-lg border border-border bg-card p-1">
          <Button size="sm" variant={viewMode === 'day' ? 'secondary' : 'ghost'} onClick={() => setViewMode('day')}>Day</Button>
          <Button size="sm" variant={viewMode === 'week' ? 'secondary' : 'ghost'} onClick={() => setViewMode('week')}>Week</Button>
          <Button size="sm" variant={viewMode === 'month' ? 'secondary' : 'ghost'} onClick={() => setViewMode('month')}>Month</Button>
          <Button size="sm" variant={viewMode === 'rolling3' ? 'secondary' : 'ghost'} onClick={() => setViewMode('rolling3')}>3 Months</Button>
          <Button size="sm" variant={viewMode === 'quarter' ? 'secondary' : 'ghost'} onClick={() => setViewMode('quarter')}>Quarter</Button>
          <Button size="sm" variant={viewMode === 'year' ? 'secondary' : 'ghost'} onClick={() => setViewMode('year')}>Year</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button size="icon-sm" variant="outline" onClick={goPrev} aria-label="Previous period"><ChevronLeft /></Button>
          <Button size="sm" variant="outline" onClick={goToday}>Today</Button>
          <Button size="icon-sm" variant="outline" onClick={goNext} aria-label="Next period"><ChevronRight /></Button>
          <span className="ml-1 text-base font-medium">{periodLabel}</span>

          {/* Quick-jump controls, independent of the current view's own Prev/Next step — handy for
              skipping around quickly while zoomed into Quarter/Year without spamming Prev/Next. */}
          <div className="ml-2 flex items-center gap-1 rounded-md border border-border p-0.5">
            <Button size="icon-sm" variant="ghost" onClick={() => jumpMonth(-1)} aria-label="Back a month" title="Back a month">
              <ChevronsLeft className="size-3.5" />
            </Button>
            <span className="px-0.5 text-[11px] text-muted-foreground">Month</span>
            <Button size="icon-sm" variant="ghost" onClick={() => jumpMonth(1)} aria-label="Forward a month" title="Forward a month">
              <ChevronsRight className="size-3.5" />
            </Button>
          </div>
          <div className="flex items-center gap-1 rounded-md border border-border p-0.5">
            <Button size="icon-sm" variant="ghost" onClick={() => jumpQuarter(-1)} aria-label="Back a quarter" title="Back a quarter">
              <ChevronsLeft className="size-3.5" />
            </Button>
            <span className="px-0.5 text-[11px] text-muted-foreground">Quarter</span>
            <Button size="icon-sm" variant="ghost" onClick={() => jumpQuarter(1)} aria-label="Forward a quarter" title="Forward a quarter">
              <ChevronsRight className="size-3.5" />
            </Button>
          </div>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button size="sm" variant="outline">
                <ListFilter /> Crews ({selectedCount}/{totalCount})
              </Button>
            }
          />
          <DropdownMenuContent align="end" className="w-64">
            <div className="flex items-center justify-between px-1.5 py-1">
              <button className="text-xs text-info" onClick={() => setSelectedTeamIds('all')}>Select all</button>
              <button className="text-xs text-info" onClick={() => setSelectedTeamIds([])}>Clear all</button>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>QPaint Teams</DropdownMenuLabel>
              {teams.filter((t) => t.type === 'QPaint').map((t) => (
                <DropdownMenuCheckboxItem
                  key={t.id}
                  checked={effectiveSelected.includes(t.id)}
                  onCheckedChange={() => toggleTeam(t.id)}
                >
                  <TeamColorDot team={t} className="mr-1.5" />
                  {t.name}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Contractors</DropdownMenuLabel>
              {contractors.map((c) => {
                const cTeams = teams.filter((t) => t.contractorId === c.id)
                return (
                  <div key={c.id}>
                    {cTeams.map((t) => (
                      <DropdownMenuCheckboxItem
                        key={t.id}
                        checked={effectiveSelected.includes(t.id)}
                        onCheckedChange={() => toggleTeam(t.id)}
                      >
                        <TeamColorDot team={t} className="mr-1.5" />
                        {cTeams.length > 1 ? `${c.nickname || c.name} — ${t.name}` : c.nickname || c.name}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </div>
                )
              })}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Same 4 numbers as the Capacity Board dashboard, so switching tabs to check them isn't
          necessary — but scoped to whatever's currently in view here (Day/Week/Month/3 Months/
          Quarter/Year) rather than Capacity Board's own separate Weekly/Monthly toggle. Laid out
          icon-beside-value (not icon-above-value) and shrunk overall, with the two conditional
          explainer lines moved into a `title` tooltip — together these used to be tall enough,
          stacked three lines deep on some cards, to be the main reason this page needed its own
          page-level scroll on top of the calendar's already-scrollable grid below it. */}
      <div className="grid shrink-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Card
          className="flex-row items-center gap-2.5 p-2.5 transition hover:shadow-md"
          title={
            targetInfo.missingMonths > 0
              ? targetInfo.totalMonths === 1
                ? 'No target set for this month'
                : `No target set for ${targetInfo.missingMonths} of ${targetInfo.totalMonths} months`
              : undefined
          }
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Target className="size-3.5" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[11px] text-muted-foreground">{PERIOD_ADJECTIVE[viewMode]} target</p>
            <p className="text-lg leading-tight font-semibold tracking-tight">{formatCurrency(targetInfo.total)}</p>
          </div>
          {targetInfo.missingMonths > 0 && <TriangleAlert className="ml-auto size-3.5 shrink-0 text-warning" />}
          <CardInfo title={`${PERIOD_ADJECTIVE[viewMode]} target`} className={targetInfo.missingMonths > 0 ? 'ml-0' : undefined}>
            <InfoSection heading="What it is">
              <p>The amount of work (in dollars) QPaint is aiming to book for the period you're looking at.</p>
            </InfoSection>
            <InfoSection heading="Where it comes from">
              <p>
                Each month has a dollar target, set in <strong>Production → Configure targets</strong>. Nothing on this page changes it.
              </p>
            </InfoSection>
            <InfoSection heading="How it's worked out">
              {viewMode === 'day' && <p>The month's target ÷ 4.33 weeks ÷ 7 days — one day's share of the month containing the date shown.</p>}
              {viewMode === 'week' && <p>The month's target ÷ 4.33 weeks — one week's share of the month containing the week's start date.</p>}
              {viewMode !== 'day' && viewMode !== 'week' && <p>The monthly targets of every month in view, added together.</p>}
            </InfoSection>
            <InfoSection heading="This period">
              {targetMonthRows.map((m) => (
                <p key={m.label} className="flex justify-between gap-3">
                  <span>{m.label}</span>
                  <span className={cn('font-semibold tabular-nums', m.dollars == null && 'text-warning')}>
                    {m.dollars == null ? 'No target set' : formatCurrency(m.dollars)}
                  </span>
                </p>
              ))}
              {(viewMode === 'day' || viewMode === 'week') && (
                <p className="text-muted-foreground">
                  Shown here for {PERIOD_PHRASE[viewMode]}: {formatCurrency(targetInfo.total)}
                </p>
              )}
              {targetInfo.missingMonths > 0 && <p className="text-warning">A month with no target counts as $0, which makes the Gap look better than it is.</p>}
            </InfoSection>
          </CardInfo>
        </Card>
        <Card className="flex-row items-center gap-2.5 p-2.5 transition hover:shadow-md">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-info-bg text-info">
            <CalendarCheck className="size-3.5" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[11px] text-muted-foreground">Scheduled {PERIOD_PHRASE[viewMode]}</p>
            <p className="text-lg leading-tight font-semibold tracking-tight">{formatCurrency(scheduledTotal)}</p>
            {crewsFiltered && (
              <p className="truncate text-[10px] text-muted-foreground" title="Scheduled value of only the crews currently shown. The big figure always counts every crew.">
                {formatCurrency(scheduledOnScreen)} for crews shown
              </p>
            )}
          </div>
          <CardInfo title={`Scheduled ${PERIOD_PHRASE[viewMode]}`}>
            <InfoSection heading="What it is">
              <p>The dollar value of all the work booked onto the calendar for the period you're viewing.</p>
            </InfoSection>
            <InfoSection heading="How it's worked out">
              <ol className="list-decimal space-y-1 pl-4">
                <li>Every phase (bar) is worth its job's deal value × (the phase's hours ÷ the job's target hours).</li>
                <li>A phase's value is spread evenly over its <strong>working days (Mon–Fri)</strong>. Weekends carry none.</li>
                <li>Scheduled adds up, for every phase, the value of the working days that fall <strong>inside the period you're viewing</strong>.</li>
              </ol>
              <p>
                So a phase that runs across two months is <strong>shared between them</strong> by working days — e.g. a phase with 3 working days in
                this month and 7 in the next adds 30% of its value here and 70% there. Nothing is counted twice.
              </p>
            </InfoSection>
            <InfoSection heading="Good to know">
              <ul className="list-disc space-y-1 pl-4">
                <li>
                  The big figure always includes <strong>every crew and contractor</strong> — the Crews filter only changes which rows you see. When
                  you've filtered, the figure for just the crews on screen is shown under it.
                </li>
                <li>A phase that sits only on a weekend (marked ⚠ on its bar) is counted on the day it's booked, since it has no weekdays to spread over.</li>
                <li>A job with no target hours set in Pipedrive has no value per hour, so its phases add $0.</li>
              </ul>
            </InfoSection>
            <InfoSection heading="This period">
              <p className="flex justify-between gap-3">
                <span>QPaint crews</span>
                <span className="font-semibold tabular-nums">{formatCurrency(scheduledBreakdown.qpaintTotal)}</span>
              </p>
              <p className="flex justify-between gap-3">
                <span>Contractors</span>
                <span className="font-semibold tabular-nums">{formatCurrency(scheduledBreakdown.contractorTotal)}</span>
              </p>
              {crewsFiltered && (
                <p className="flex justify-between gap-3">
                  <span>Crews currently shown</span>
                  <span className="font-semibold tabular-nums">{formatCurrency(scheduledOnScreen)}</span>
                </p>
              )}
              <p className="flex justify-between gap-3 border-t border-border pt-1.5">
                <span className="font-medium">Total, all crews ({scheduledBreakdown.jobs.length} job{scheduledBreakdown.jobs.length === 1 ? '' : 's'})</span>
                <span className="font-semibold tabular-nums">{formatCurrency(scheduledBreakdown.total)}</span>
              </p>
              {scheduledBreakdown.weekendOnly.phases > 0 && (
                <p className="text-muted-foreground">
                  Includes {scheduledBreakdown.weekendOnly.phases} weekend-only phase{scheduledBreakdown.weekendOnly.phases === 1 ? '' : 's'} (
                  {formatCurrency(scheduledBreakdown.weekendOnly.dollars)}), counted on the weekend day{scheduledBreakdown.weekendOnly.phases === 1 ? ' it is' : 's they are'} booked.
                </p>
              )}
            </InfoSection>
            <InfoSection heading="Job by job">
              <JobShareList jobs={scheduledBreakdown.jobs} />
            </InfoSection>
          </CardInfo>
        </Card>
        <Card
          className="flex-row items-center gap-2.5 p-2.5 transition hover:shadow-md"
          title={`Production % × deal value, jobs scheduled ${PERIOD_PHRASE[viewMode]}`}
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-success-bg text-success">
            <TrendingUp className="size-3.5" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[11px] text-muted-foreground">Actual</p>
            <p className="text-lg leading-tight font-semibold tracking-tight">{formatCurrency(actualTotal)}</p>
          </div>
          <CardInfo title="Actual">
            <InfoSection heading="What it is">
              <p>The dollar value of the work that has actually been <strong>done</strong> in the period, based on progress — not on what was booked.</p>
            </InfoSection>
            <InfoSection heading="How it's worked out">
              <ol className="list-decimal space-y-1 pl-4">
                <li>
                  For each phase: its value × its <strong>% complete</strong> (the Progress % entered on the phase), then the share of that falling on
                  working days inside the period.
                </li>
                <li>
                  If someone has set a <strong>manual Production %</strong> on a job, that single % × the job's deal value is used instead, split across
                  periods by each phase's share of the job's hours.
                </li>
              </ol>
              <p>Like Scheduled, a phase crossing two periods is shared by working days, so work is never counted in two months.</p>
            </InfoSection>
            <InfoSection heading="Good to know">
              <ul className="list-disc space-y-1 pl-4">
                <li>Actual only moves when progress is updated — a phase booked but not yet marked as progressing adds $0 here while still counting in Scheduled.</li>
                <li>Hours used (from Pipedrive) are not part of this number.</li>
              </ul>
            </InfoSection>
            <InfoSection heading="This period">
              <p className="flex justify-between gap-3 border-b border-border pb-1.5">
                <span className="font-medium">Total ({actualBreakdown.jobs.length} job{actualBreakdown.jobs.length === 1 ? '' : 's'})</span>
                <span className="font-semibold tabular-nums">{formatCurrency(actualBreakdown.total)}</span>
              </p>
              <JobShareList jobs={actualBreakdown.jobs} showShare={false} />
            </InfoSection>
          </CardInfo>
        </Card>
        <Card className={cn('flex-row items-center gap-2.5 p-2.5 transition hover:shadow-md', gap < 0 ? 'bg-warning-bg' : 'bg-success-bg')}>
          <span
            className={cn(
              'flex size-7 shrink-0 items-center justify-center rounded-full',
              gap < 0 ? 'bg-warning/15 text-warning' : 'bg-success/15 text-success',
            )}
          >
            {gap < 0 ? <TrendingDown className="size-3.5" /> : <TrendingUp className="size-3.5" />}
          </span>
          <div className="min-w-0">
            <p className={cn('truncate text-[11px]', gap < 0 ? 'text-warning' : 'text-success')}>Gap to target</p>
            <p className={cn('text-lg leading-tight font-semibold tracking-tight', gap < 0 ? 'text-warning' : 'text-success')}>
              {formatCurrency(gap)}
            </p>
          </div>
          <CardInfo title="Gap to target">
            <InfoSection heading="What it is">
              <p>How far the booked work is from the target for this period.</p>
            </InfoSection>
            <InfoSection heading="How it's worked out">
              <p>
                <strong>Scheduled − Target</strong>
              </p>
              <p className="rounded-md bg-muted px-2.5 py-1.5 text-xs tabular-nums">
                {formatCurrency(scheduledTotal)} − {formatCurrency(targetInfo.total)} = {formatCurrency(gap)}
              </p>
            </InfoSection>
            <InfoSection heading="How to read it">
              <ul className="list-disc space-y-1 pl-4">
                <li><strong>Negative (amber):</strong> that much more work still needs booking to reach the target.</li>
                <li><strong>Positive (green):</strong> the period is booked beyond the target.</li>
              </ul>
              <p>It compares <em>booked</em> work to the target. It isn't about work completed — that's the Actual card.</p>
            </InfoSection>
          </CardInfo>
        </Card>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        {/* corner — sits above both frozen panes */}
        <div
          style={{ width: LABEL_COL_WIDTH, height: HEADER_HEIGHT }}
          className="absolute top-0 left-0 z-30 flex items-end border-r border-b border-border bg-card p-4 pb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase"
        >
          Team / Contractor
        </div>

        {/* Pinned on screen (doesn't scroll with the grid) — shows whichever month is currently
            in view while scrolling through 3 Months/Quarter/Year, since the header only labels
            each month once at its first column. */}
        {showVisibleMonthBadge && visibleMonthLabel && (
          <div className="absolute top-2 right-3 z-30 rounded-full border border-border bg-popover px-3 py-1 text-xs font-medium shadow-sm">
            {visibleMonthLabel}
          </div>
        )}

        {/* frozen header row (dates) — horizontal position mirrors the body's scrollLeft via JS */}
        <div
          ref={headerScrollRef}
          style={{ left: LABEL_COL_WIDTH, right: 0, height: HEADER_HEIGHT }}
          className="absolute top-0 z-20 overflow-hidden border-b border-border bg-card"
        >
          <div style={{ width: days.length * colWidth }}>
            {/* month band — one labelled segment per month, spanning every day column it covers */}
            <div className="flex border-b border-border/60" style={{ height: MONTH_BAND_HEIGHT }}>
              {monthSegments.map((seg, i) => (
                <div
                  key={i}
                  style={{ width: seg.span * colWidth }}
                  className={cn(
                    'flex items-center justify-center truncate border-l border-border/40 text-xs font-semibold text-muted-foreground',
                    i === 0 && 'border-l-0',
                  )}
                >
                  {seg.label}
                </div>
              ))}
            </div>
            <div className="flex" style={{ height: DAY_HEADER_HEIGHT }}>
              {days.map((d, i) => {
                const isToday = toIso(d) === todayIsoStr
                // Quarter/Year columns are too narrow for a weekday label — just the day number.
                const compact = colWidth < 24
                return (
                  <div key={i} style={{ width: colWidth }} className="flex flex-col items-center justify-end gap-0.5 pb-2">
                    {!compact && <span className="text-[11px] text-muted-foreground">{d.toLocaleDateString('en-AU', { weekday: 'short' })}</span>}
                    <span
                      className={
                        isToday
                          ? `flex items-center justify-center rounded-full bg-info font-semibold text-white ${compact ? 'size-4 text-[9px]' : 'size-6 text-xs'}`
                          : compact
                            ? 'text-[10px]'
                            : 'text-sm font-medium'
                      }
                    >
                      {d.getDate()}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* frozen label column — vertical position mirrors the body's scrollTop via JS */}
        <div
          ref={labelScrollRef}
          style={{ top: HEADER_HEIGHT, bottom: 0, width: LABEL_COL_WIDTH }}
          className="absolute left-0 z-20 overflow-hidden border-r border-border bg-card"
        >
          <DndContext sensors={dragSensors} onDragEnd={handleRowDragEnd}>
            <SortableContext items={draggableRowIds} strategy={verticalListSortingStrategy}>
              {rows.map((row) => (
                <SortableLabelRow
                  key={`label-${row.key}`}
                  row={row}
                  color={row.teamId ? getTeamColors(teams.find((t) => t.id === row.teamId)!).bg : null}
                  onColorChange={(v) => updateTeam(row.teamId!, { color: v })}
                />
              ))}
            </SortableContext>
          </DndContext>
        </div>

        {/* scrollable body — the only real scrollbar; header + label panes mirror this via JS */}
        <div
          ref={bodyScrollRef}
          onScroll={handleBodyScroll}
          style={{ top: HEADER_HEIGHT, left: LABEL_COL_WIDTH, right: 0, bottom: 0 }}
          className="absolute overflow-auto"
        >
          <div
            className="relative grid"
            style={{
              gridTemplateColumns: `repeat(${days.length}, ${colWidth}px)`,
              gridAutoRows: `${ROW_HEIGHT}px`,
              width: days.length * colWidth,
              minHeight: rows.length * ROW_HEIGHT,
            }}
          >
            {/* column backgrounds: weekend tint + today highlight, full height. A slightly bolder
                left border on the 1st of each month gives Quarter/Year's long scroll a visual
                anchor — otherwise hundreds of narrow same-width columns are hard to scan. */}
            {days.map((d, i) => {
              const isWeekend = d.getDay() === 0 || d.getDay() === 6
              const isToday = toIso(d) === todayIsoStr
              const isMonthStart = d.getDate() === 1
              return (
                <div
                  key={i}
                  style={{ gridColumn: i + 1, gridRow: `1 / ${rows.length + 1}` }}
                  className={cn(
                    isMonthStart ? 'border-l-2 border-l-foreground/20' : 'border-l border-border/60',
                    isToday ? 'bg-info-bg/70' : isWeekend ? 'bg-muted/50' : '',
                  )}
                />
              )
            })}

            {/* row backgrounds for non-clickable rows (section dividers + multi-crew contractor
                company rows) — nothing here has a teamId to add a phase against, so a muted band
                across the full row signals that instead of looking identical to a real crew row. */}
            {rows.map((row, rowIdx) => {
              if (row.teamId) return null
              return (
                <div
                  key={`rowbg-${row.key}`}
                  style={{ gridColumn: `1 / ${days.length + 1}`, gridRow: rowIdx + 1 }}
                  className="bg-muted/40"
                />
              )
            })}

            {/* row separators across the day columns (grid lines) */}
            {rows.map((row, rowIdx) =>
              days.map((_, i) => (
                <div
                  key={`gridline-${row.key}-${i}`}
                  style={{ gridColumn: i + 1, gridRow: rowIdx + 1 }}
                  className="border-t border-border/60"
                />
              )),
            )}

            {rows.length === 0 && (
              <div style={{ gridColumn: `1 / ${days.length + 1}`, gridRow: 1 }} className="py-6 text-center text-sm text-muted-foreground">
                No crews selected — use the Crews filter above.
              </div>
            )}

            {/* click-to-add targets */}
            {rows.flatMap((row, rowIdx) => {
              if (!row.teamId) return []
              return days.map((d) => (
                <button
                  key={`${row.key}-${toIso(d)}`}
                  type="button"
                  style={{ gridColumn: dayColumn(d), gridRow: rowIdx + 1 }}
                  className="h-full w-full cursor-pointer hover:bg-accent/40"
                  onClick={() => openCreate(row.teamId!, d)}
                  aria-label={`Add phase for ${row.label} on ${toIso(d)}`}
                />
              ))
            })}

            {/* schedule block bars */}
            {rows.map((row, rowIdx) => {
              if (!row.teamId) return null
              const team = teams.find((t) => t.id === row.teamId)
              const { gradient, text } = getTeamGradient(team!)
              const blocks = scheduleBlocks.filter((b) => {
                if (b.teamId !== row.teamId) return false
                return toDate(b.startDate) <= windowEndOfDay && toDate(b.endDate) >= windowStart
              })
              return blocks.map((block) => {
                const job = jobs.find((j) => j.id === block.jobId)
                const isDragging = dragPreview?.dragging && dragPreview.blockId === block.id
                let effStart = toDate(block.startDate)
                let effEnd = toDate(block.endDate)
                let effRowIdx = rowIdx
                let effGradient = gradient
                let effText = text
                if (isDragging && dragPreview) {
                  if (dragPreview.kind === 'move') {
                    effStart = addDays(effStart, dragPreview.dayDelta)
                    effEnd = addDays(effEnd, dragPreview.dayDelta)
                    if (dragPreview.rowDelta !== 0) {
                      const targetRow = rows[rowIdx + dragPreview.rowDelta]
                      if (targetRow?.teamId) {
                        effRowIdx = rowIdx + dragPreview.rowDelta
                        const targetTeam = teams.find((t) => t.id === targetRow.teamId)
                        if (targetTeam) {
                          const g = getTeamGradient(targetTeam)
                          effGradient = g.gradient
                          effText = g.text
                        }
                      }
                    }
                  } else if (dragPreview.kind === 'resize-start') {
                    const candidate = addDays(effStart, dragPreview.dayDelta)
                    if (candidate <= effEnd) effStart = candidate
                  } else if (dragPreview.kind === 'resize-end') {
                    const candidate = addDays(effEnd, dragPreview.dayDelta)
                    if (candidate >= effStart) effEnd = candidate
                  }
                }
                const clippedStart = effStart < windowStart ? windowStart : effStart
                const clippedEnd = effEnd > windowEnd ? windowEnd : effEnd
                const warn = runsIntoWeekend(toIso(effEnd))
                const warnText = warn ? weekendWarning(toIso(effStart), toIso(effEnd), block.phaseHours) : ''
                // How much of this phase's value falls inside the period on screen (it's shared by working
                // days when a phase runs past the edge of the period).
                const inViewPct = block.phaseHours > 0 ? Math.round((hoursInWindow(block, windowStart, windowEnd) / block.phaseHours) * 100) : 100
                const sharedAcrossPeriods = !isDragging && inViewPct > 0 && inViewPct < 100 && (toDate(block.startDate) < windowStart || toDate(block.endDate) > windowEnd)
                const inViewWord = viewMode === 'day' ? 'today' : viewMode === 'week' ? 'this week' : viewMode === 'month' ? 'this month' : 'in view'
                const label = `${block.workArea} · ${job ? jobDisplayName(job) : ''}`
                return (
                  <button
                    key={block.id}
                    type="button"
                    style={{
                      gridColumn: `${dayColumn(clippedStart)} / ${dayColumn(clippedEnd) + 1}`,
                      gridRow: effRowIdx + 1,
                      backgroundImage: effGradient,
                      color: effText,
                      touchAction: 'none',
                    }}
                    className={cn(
                      'group relative m-1 flex min-w-0 cursor-grab items-center gap-1 rounded-md px-2.5 text-xs font-medium shadow-sm ring-1 ring-black/5 transition hover:brightness-105 hover:shadow-md',
                      isDragging && 'z-10 cursor-grabbing shadow-lg ring-2 ring-foreground/50 transition-none',
                    )}
                    onPointerDown={(e) => startDrag(e, block, 'move', rowIdx)}
                    title={`${job?.address} — ${block.workArea}${sharedAcrossPeriods ? ` — ${inViewPct}% of this phase falls ${inViewWord}` : ''}${warn ? ` — ⚠ ${warnText}` : ''} — drag to move, drag the edges to resize`}
                  >
                    <span
                      className="absolute inset-y-0 left-0 w-2 cursor-ew-resize rounded-l-md hover:bg-black/10"
                      onPointerDown={(e) => {
                        e.stopPropagation()
                        startDrag(e, block, 'resize-start', rowIdx)
                      }}
                    />
                    <span className="min-w-0 truncate">{label}</span>
                    {sharedAcrossPeriods && (viewMode === 'day' || viewMode === 'week' || viewMode === 'month') && (
                      <span className="shrink-0 rounded bg-black/15 px-1 text-[10px] leading-4 font-semibold">{inViewPct}% {inViewWord}</span>
                    )}
                    {warn && (
                      <Tooltip>
                        <TooltipTrigger render={<span className="shrink-0" aria-label={warnText} />}>
                          <TriangleAlert className="size-3.5" />
                        </TooltipTrigger>
                        <TooltipContent>{warnText}</TooltipContent>
                      </Tooltip>
                    )}
                    <span
                      className="absolute inset-y-0 right-0 w-2 cursor-ew-resize rounded-r-md hover:bg-black/10"
                      onPointerDown={(e) => {
                        e.stopPropagation()
                        startDrag(e, block, 'resize-end', rowIdx)
                      }}
                    />
                  </button>
                )
              })
            })}
          </div>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        A <TriangleAlert className="inline size-3 align-[-1px]" /> on a bar means that phase ends on a weekend — hover it for details. Clicking an empty slot opens the Add Phase form pre-filled with that Team + date. Click an existing bar to edit it, or drag it
        to move the phase to a new date/crew — drag its left or right edge to shrink or extend it. Moves and resizes save
        automatically. Click the color swatch next to a crew's name to change its calendar color.
      </p>

      <AddEditPhaseDialog state={dialogState} onOpenChange={(open) => setDialogState((s) => ({ ...s, open }))} />
    </div>
  )
}
