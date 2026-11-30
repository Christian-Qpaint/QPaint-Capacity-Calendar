import { CardInfo, InfoSection } from '@/components/CardInfo'
import { formatCurrency } from '@/lib/formulas'
import { cn } from '@/lib/utils'
import type { ScheduledBreakdown, WindowJobShare } from '@/lib/dataAccess'

// The (i) explainers for the four target/scheduled/actual/gap figures. They're used on the
// Scheduler, the Production page and the Sales page, so one wording explains the same number
// wherever it appears. Pass the period words for the page (e.g. "this week") and its live figures.

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export function JobShareList({ jobs, limit = 8, showShare = true }: { jobs: WindowJobShare[]; limit?: number; showShare?: boolean }) {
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

export function TargetInfo({
  title,
  granularity,
  months,
  total,
  periodPhrase,
  className,
}: {
  title: string
  /** 'day' / 'week' prorate the month containing the date; 'months' adds whole months together. */
  granularity: 'day' | 'week' | 'months'
  months: { label: string; dollars?: number }[]
  total: number
  periodPhrase: string
  className?: string
}) {
  const missing = months.filter((m) => m.dollars == null).length
  return (
    <CardInfo title={title} className={className}>
      <InfoSection heading="What it is">
        <p>The amount of work (in dollars) QPaint is aiming to book for the period you're looking at.</p>
      </InfoSection>
      <InfoSection heading="Where it comes from">
        <p>
          Each month has a dollar target, set in <strong>Production → Configure targets</strong>. Nothing on this page changes it.
        </p>
      </InfoSection>
      <InfoSection heading="How it's worked out">
        {granularity === 'day' && <p>The month's target ÷ 4.33 weeks ÷ 7 days — one day's share of the month containing the date you're viewing.</p>}
        {granularity === 'week' && <p>The month's target ÷ 4.33 weeks — one week's share of the month containing the date you're viewing.</p>}
        {granularity === 'months' && <p>The monthly targets of every month in view, added together.</p>}
      </InfoSection>
      <InfoSection heading="This period">
        {months.map((m) => (
          <p key={m.label} className="flex justify-between gap-3">
            <span>{m.label}</span>
            <span className={cn('font-semibold tabular-nums', m.dollars == null && 'text-warning')}>
              {m.dollars == null ? 'No target set' : formatCurrency(m.dollars)}
            </span>
          </p>
        ))}
        {(granularity === 'day' || granularity === 'week') && (
          <p className="text-muted-foreground">
            Shown here for {periodPhrase}: {formatCurrency(total)}
          </p>
        )}
        {missing > 0 && <p className="text-warning">A month with no target counts as $0, which makes the Gap look better than it is.</p>}
      </InfoSection>
    </CardInfo>
  )
}

export function ScheduledInfo({
  title,
  breakdown,
  crewFilter,
}: {
  title: string
  breakdown: ScheduledBreakdown
  /** Only on pages with a Crews filter (the Scheduler): the figure for the crews currently shown. */
  crewFilter?: { onScreen: number; active: boolean }
}) {
  return (
    <CardInfo title={title}>
      <InfoSection heading="What it is">
        <p>The dollar value of all the work booked onto the calendar for the period you're viewing.</p>
      </InfoSection>
      <InfoSection heading="How it's worked out">
        <ol className="list-decimal space-y-1 pl-4">
          <li>Every phase (bar on the Scheduler) is worth its job's deal value × (the phase's hours ÷ the job's target hours).</li>
          <li>A phase's value is spread evenly over its <strong>working days (Mon–Fri)</strong>. Weekends carry none.</li>
          <li>Scheduled adds up, for every phase, the value of the working days that fall <strong>inside the period you're viewing</strong>.</li>
        </ol>
        <p>
          So a phase that runs across two periods is <strong>shared between them</strong> by working days — e.g. a phase with 3 working days in this
          month and 7 in the next adds 30% of its value here and 70% there. Nothing is counted twice.
        </p>
      </InfoSection>
      <InfoSection heading="Good to know">
        <ul className="list-disc space-y-1 pl-4">
          <li>
            It includes <strong>every crew and contractor</strong>.
            {crewFilter ? " The Crews filter only changes which rows you see; when you've filtered, the figure for just the crews on screen is shown under it." : ''}
          </li>
          <li>A phase that sits only on a weekend (marked ⚠ on its bar) is counted on the day it's booked, since it has no weekdays to spread over.</li>
          <li>A job with no target hours set in Pipedrive has no value per hour, so its phases add $0.</li>
        </ul>
      </InfoSection>
      <InfoSection heading="This period">
        <p className="flex justify-between gap-3">
          <span>QPaint crews</span>
          <span className="font-semibold tabular-nums">{formatCurrency(breakdown.qpaintTotal)}</span>
        </p>
        <p className="flex justify-between gap-3">
          <span>Contractors</span>
          <span className="font-semibold tabular-nums">{formatCurrency(breakdown.contractorTotal)}</span>
        </p>
        {crewFilter?.active && (
          <p className="flex justify-between gap-3">
            <span>Crews currently shown</span>
            <span className="font-semibold tabular-nums">{formatCurrency(crewFilter.onScreen)}</span>
          </p>
        )}
        <p className="flex justify-between gap-3 border-t border-border pt-1.5">
          <span className="font-medium">Total, all crews ({breakdown.jobs.length} job{breakdown.jobs.length === 1 ? '' : 's'})</span>
          <span className="font-semibold tabular-nums">{formatCurrency(breakdown.total)}</span>
        </p>
        {breakdown.weekendOnly.phases > 0 && (
          <p className="text-muted-foreground">
            Includes {breakdown.weekendOnly.phases} weekend-only phase{breakdown.weekendOnly.phases === 1 ? '' : 's'} (
            {formatCurrency(breakdown.weekendOnly.dollars)}), counted on the weekend day{breakdown.weekendOnly.phases === 1 ? ' it is' : 's they are'} booked.
          </p>
        )}
      </InfoSection>
      <InfoSection heading="Job by job">
        <JobShareList jobs={breakdown.jobs} />
      </InfoSection>
    </CardInfo>
  )
}

export function ActualInfo({ breakdown, title = 'Actual' }: { breakdown: { total: number; jobs: WindowJobShare[] }; title?: string }) {
  return (
    <CardInfo title={title}>
      <InfoSection heading="What it is">
        <p>The dollar value of the work that has actually been <strong>done</strong> in the period, based on progress — not on what was booked.</p>
      </InfoSection>
      <InfoSection heading="How it's worked out">
        <ol className="list-decimal space-y-1 pl-4">
          <li>
            For each phase: its value × its <strong>% complete</strong> (the Progress % entered on the phase), then the share of that falling on working
            days inside the period.
          </li>
          <li>
            If someone has set a <strong>manual Production %</strong> on a job, that single % × the job's deal value is used instead, split across periods by
            each phase's share of the job's hours.
          </li>
        </ol>
        <p>Like Scheduled, a phase crossing two periods is shared by working days, so work is never counted in two periods.</p>
      </InfoSection>
      <InfoSection heading="Good to know">
        <ul className="list-disc space-y-1 pl-4">
          <li>Actual only moves when progress is updated — a phase booked but not yet marked as progressing adds $0 here while still counting in Scheduled.</li>
          <li>Hours used (from Pipedrive) are not part of this number.</li>
        </ul>
      </InfoSection>
      <InfoSection heading="This period">
        <p className="flex justify-between gap-3 border-b border-border pb-1.5">
          <span className="font-medium">Total ({breakdown.jobs.length} job{breakdown.jobs.length === 1 ? '' : 's'})</span>
          <span className="font-semibold tabular-nums">{formatCurrency(breakdown.total)}</span>
        </p>
        <JobShareList jobs={breakdown.jobs} showShare={false} />
      </InfoSection>
    </CardInfo>
  )
}

export function GapInfo({ scheduled, target, gap, title = 'Gap to target' }: { scheduled: number; target: number; gap: number; title?: string }) {
  return (
    <CardInfo title={title}>
      <InfoSection heading="What it is">
        <p>How far the booked work is from the target for this period.</p>
      </InfoSection>
      <InfoSection heading="How it's worked out">
        <p>
          <strong>Scheduled − Target</strong>
        </p>
        <p className="rounded-md bg-muted px-2.5 py-1.5 text-xs tabular-nums">
          {formatCurrency(scheduled)} − {formatCurrency(target)} = {formatCurrency(gap)}
        </p>
      </InfoSection>
      <InfoSection heading="How to read it">
        <ul className="list-disc space-y-1 pl-4">
          <li><strong>Negative (amber):</strong> that much more work still needs booking to reach the target.</li>
          <li><strong>Positive (green):</strong> the period is booked beyond the target.</li>
        </ul>
        <p>It compares <em>booked</em> work to the target. It isn't about work completed — that's the Actual figure.</p>
      </InfoSection>
    </CardInfo>
  )
}

const INLINE_INFO = 'ml-0.5 size-5 self-center'

/** (i) next to a job card's "Production" label. */
export function ProductionPercentInfo({
  source,
  percent,
  actualDollars,
  dealValue,
  showDollars,
}: {
  source: 'computed' | 'manual'
  percent: number
  actualDollars?: number
  dealValue?: number
  showDollars: boolean
}) {
  return (
    <CardInfo title="Production %" className={INLINE_INFO}>
      <InfoSection heading="What it is">
        <p>How much of this job's work is finished, as a percentage.</p>
      </InfoSection>
      <InfoSection heading="How this job's figure is worked out">
        {source === 'manual' ? (
          <p>
            Someone typed a <strong>manual Production %</strong> on this job, so that number is used. It stays until it's reset with <strong>Resync</strong>,
            which goes back to the calculated figure.
          </p>
        ) : (
          <p>
            It's <strong>calculated</strong> from the job's scheduled phases: each phase's Progress % (the % complete entered on it) counts in proportion to the
            phase's hours compared with the job's total target hours, and they're added together. A job with no progress entered shows 0%.
          </p>
        )}
        <p>
          Currently <strong>{Math.round(percent)}%</strong> ({source === 'manual' ? 'manual' : 'calculated'}).
        </p>
      </InfoSection>
      {showDollars && actualDollars != null && dealValue != null && (
        <InfoSection heading="The dollar line underneath">
          <p>
            Production % × the job's deal value = <strong>{formatCurrency(actualDollars)}</strong> of {formatCurrency(dealValue)}. This is the work done so far, in dollars.
          </p>
        </InfoSection>
      )}
    </CardInfo>
  )
}

/** (i) next to a job card's "Hours" label. */
export function HoursInfo({ actual, target, overBudget }: { actual: number; target: number; overBudget: boolean }) {
  const pct = target > 0 ? Math.round((actual / target) * 100) : actual > 0 ? 100 : 0
  return (
    <CardInfo title="Hours" className={INLINE_INFO}>
      <InfoSection heading="What it is">
        <p>How many hours have been used on this job compared with how many were allowed for it.</p>
      </InfoSection>
      <InfoSection heading="Where the numbers come from">
        <ul className="list-disc space-y-1 pl-4">
          <li><strong>Hours used</strong> — Pipedrive's "Actual Hours to Date" on the deal. It can't be edited here.</li>
          <li><strong>Hours allowed (target)</strong> — set in Pipedrive when the quote was accepted, then locked.</li>
          <li><strong>The percentage</strong> — hours used ÷ hours allowed.</li>
        </ul>
        <p>Hours logged by crews are not part of this figure.</p>
      </InfoSection>
      <InfoSection heading="This job">
        <p className="flex justify-between gap-3">
          <span>Used</span>
          <span className="font-semibold tabular-nums">{Math.round(actual)} hrs</span>
        </p>
        <p className="flex justify-between gap-3">
          <span>Allowed</span>
          <span className="font-semibold tabular-nums">{Math.round(target)} hrs</span>
        </p>
        <p className="flex justify-between gap-3 border-t border-border pt-1.5">
          <span>Used so far</span>
          <span className={cn('font-semibold tabular-nums', overBudget && 'text-danger')}>{pct}%</span>
        </p>
        {overBudget && <p className="text-danger">Over budget: more hours have been used than were allowed.</p>}
      </InfoSection>
    </CardInfo>
  )
}
