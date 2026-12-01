import { useEffect, useState } from 'react'
import { useData } from '@/context/DataContext'
import { useDataAccess } from '@/hooks/useDataAccess'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatCurrency, phaseValue } from '@/lib/formulas'
import { jobDisplayName } from '@/lib/jobDisplay'
import { TeamColorDot } from '@/components/TeamColorDot'
import { cn } from '@/lib/utils'
import { MapPin, Search, Trash2 } from 'lucide-react'
import type { Job, ScheduleBlock, WorkArea } from '@/types'

const WORK_AREAS: WorkArea[] = ['External', 'Internal', 'Roof', 'Epoxy Floors', 'Decks']

/** Searchable job picker — a plain <Select> becomes unusable to scroll through once there are
 * dozens of synced Pipedrive jobs, so this filters by quote ID/address/client as you type. */
function JobPicker({
  jobs,
  clients,
  value,
  onChange,
}: {
  jobs: Job[]
  clients: { id: string; name: string }[]
  value: string
  onChange: (jobId: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')

  const selectedJob = jobs.find((j) => j.id === value)
  const filtered = jobs.filter((j) => {
    if (!query) return true
    const q = query.toLowerCase()
    const clientName = clients.find((c) => c.id === j.clientId)?.name ?? ''
    return jobDisplayName(j).toLowerCase().includes(q) || clientName.toLowerCase().includes(q)
  })

  return (
    <div className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={open ? query : selectedJob ? jobDisplayName(selectedJob) : ''}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => {
            setQuery('')
            setOpen(true)
          }}
          onBlur={() => setOpen(false)}
          placeholder="Search job by address, quote ID, or client…"
          className="pl-8"
        />
      </div>
      {open && (
        <div className="absolute top-full right-0 left-0 z-50 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-popover py-1 shadow-md">
          {filtered.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">No jobs match "{query}"</p>}
          {filtered.map((j) => (
            <button
              key={j.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange(j.id)
                setOpen(false)
              }}
              className={cn(
                'flex w-full flex-col items-start gap-0.5 px-3 py-1.5 text-left text-sm hover:bg-accent',
                j.id === value && 'bg-accent',
              )}
            >
              <span className="truncate">{jobDisplayName(j)}</span>
              <span className="truncate text-xs text-muted-foreground">{clients.find((c) => c.id === j.clientId)?.name ?? 'Unknown client'}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export interface PhaseDialogState {
  open: boolean
  /** existing block being edited, or null when creating a new one */
  block: ScheduleBlock | null
  /** pre-filled defaults when creating from an empty calendar slot */
  defaultTeamId?: string
  defaultDate?: string
}

export function AddEditPhaseDialog({
  state,
  onOpenChange,
  lockedJobId,
}: {
  state: PhaseDialogState
  onOpenChange: (open: boolean) => void
  /** When set (e.g. opened from within a single Job's page) the Job select is hidden and fixed. */
  lockedJobId?: string
}) {
  const { jobs, clients, teams, addScheduleBlock, updateScheduleBlock, deleteScheduleBlock } = useData()
  const da = useDataAccess()
  const isEdit = !!state.block

  const [jobId, setJobId] = useState('')
  const [teamId, setTeamId] = useState('')
  const [workArea, setWorkArea] = useState<WorkArea>('Internal')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [phaseHours, setPhaseHours] = useState('')
  // Tracks whether the user has actually typed into Phase target hours themselves, as opposed to
  // it just holding whatever the last auto-fill wrote — only a real edit should stop the prefill
  // from updating when a different job is picked.
  const [phaseHoursTouched, setPhaseHoursTouched] = useState(false)
  // "This phase is the whole job": locks the hours to the job's full target hours (100%).
  const [fullJob, setFullJob] = useState(false)
  // Text being typed into the share-of-job % box; null when not editing it (it then just shows the
  // % worked out from the hours, so the two boxes can never disagree).
  const [percentDraft, setPercentDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  // New phases only — prefill from the job's Pipedrive-synced Target Hours (minus whatever's
  // already allocated to its other phases) so the common single-phase job needs no re-typing.
  // Clamped to 0 rather than skipped when a job's already fully allocated, so the field always
  // shows a number instead of silently staying blank.
  function suggestedPhaseHours(forJobId: string): string {
    const job = jobs.find((j) => j.id === forJobId)
    if (!job) return ''
    return String(Math.max(0, job.targetHours - da.getJobPhaseHoursTotal(job.id)))
  }

  /** A job with no phases yet defaults to "this phase is the whole job" — the common single-phase case. */
  function startsAsFullJob(forJobId: string): boolean {
    const job = jobs.find((j) => j.id === forJobId)
    return !!job && job.targetHours > 0 && da.getJobPhaseHoursTotal(job.id) === 0
  }

  useEffect(() => {
    if (!state.open) return
    setError(null)
    setConfirmingDelete(false)
    setPhaseHoursTouched(false)
    if (state.block) {
      setJobId(state.block.jobId)
      setTeamId(state.block.teamId)
      setWorkArea(state.block.workArea)
      setStartDate(state.block.startDate)
      setEndDate(state.block.endDate)
      setPhaseHours(String(state.block.phaseHours))
      const blockJob = jobs.find((j) => j.id === state.block!.jobId)
      setFullJob(!!blockJob && blockJob.targetHours > 0 && state.block.phaseHours === blockJob.targetHours)
      setPercentDraft(null)
    } else {
      const initialJobId = lockedJobId ?? ''
      setJobId(initialJobId)
      setTeamId(state.defaultTeamId ?? '')
      setWorkArea('Internal')
      setStartDate(state.defaultDate ?? '')
      setEndDate(state.defaultDate ?? '')
      // Computed inline (rather than left blank for the auto-fill effect below to fill in on the
      // next render) so a modal opened with an already-known job — the common case, since both
      // JobPhaseScheduling and JobsList open this dialog with `lockedJobId` set — shows the real
      // target hours/value on its very first paint instead of a "0" that self-corrects a moment
      // later. That effect's own closure can't see this effect's `setPhaseHoursTouched(false)`
      // until the next render, so leaving it solely responsible for the initial value raced with
      // this effect and lost every time the dialog was reopened with `phaseHoursTouched` still
      // true from a previous phase.
      setPhaseHours(suggestedPhaseHours(initialJobId))
      setFullJob(startsAsFullJob(initialJobId))
      setPercentDraft(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state])

  // Re-fill when the user picks a *different* job while the dialog is already open (the Scheduler
  // flow, where the job isn't locked and starts unselected) — it only stops once the user has
  // actually typed into the field themselves, so it never clobbers a manual edit. Doesn't need to
  // handle the dialog's initial open; the effect above already sets the correct starting value.
  useEffect(() => {
    if (!state.open || isEdit) return
    if (fullJob) {
      // Whole-job stays whole-job when a different job is picked: follow the new job's target hours.
      const picked = jobs.find((j) => j.id === jobId)
      if (picked) setPhaseHours(String(picked.targetHours))
      return
    }
    if (phaseHoursTouched) return
    setPhaseHours(suggestedPhaseHours(jobId))
    setFullJob(startsAsFullJob(jobId))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId])

  const job = jobs.find((j) => j.id === jobId)
  const previewValue = job ? phaseValue(job.totalValue, Number(phaseHours) || 0, job.targetHours) : 0
  // 0 hours is rejected: a phase's dollar value is deal value × phase hours ÷ job hours, so a 0-hour
  // phase silently counts $0 on the Scheduler even though the deal itself has a value.
  const hasHours = Number(phaseHours) > 0
  const canSave = jobId && teamId && startDate && endDate && hasHours

  // Share of the whole job this phase covers: its hours ÷ the job's target hours.
  const jobTargetHours = job?.targetHours ?? 0
  const sharePercent = jobTargetHours > 0 && phaseHours !== '' ? Math.round((Number(phaseHours) / jobTargetHours) * 1000) / 10 : null
  // Phases already on the job, not counting the one being edited.
  const otherPhaseHours = job ? da.getJobPhaseHoursTotal(job.id) - (isEdit && state.block && state.block.jobId === job.id ? state.block.phaseHours : 0) : 0
  const otherPercent = jobTargetHours > 0 ? Math.round((otherPhaseHours / jobTargetHours) * 1000) / 10 : null
  const totalPercent = otherPercent != null && sharePercent != null ? Math.round((otherPercent + sharePercent) * 10) / 10 : null

  function handlePercentChange(text: string) {
    setPercentDraft(text)
    const n = Number(text)
    if (text === '' || Number.isNaN(n) || jobTargetHours <= 0) return
    setPhaseHours(String(Math.round(((n / 100) * jobTargetHours) * 100) / 100))
    setPhaseHoursTouched(true)
  }

  function handleFullJobChange(checked: boolean) {
    setFullJob(checked)
    setPhaseHoursTouched(true)
    setPercentDraft(null)
    if (checked && jobTargetHours > 0) setPhaseHours(String(jobTargetHours))
  }

  async function handleSave() {
    if (!canSave) return
    setSaving(true)
    setError(null)
    try {
      if (isEdit && state.block) {
        await updateScheduleBlock(state.block.id, { jobId, teamId, workArea, startDate, endDate, phaseHours: Number(phaseHours) })
      } else {
        await addScheduleBlock({ jobId, teamId, workArea, startDate, endDate, phaseHours: Number(phaseHours), status: 'Scheduled', percentComplete: 0 })
      }
      onOpenChange(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save phase')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!state.block) return
    setDeleting(true)
    setError(null)
    try {
      await deleteScheduleBlock(state.block.id)
      onOpenChange(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete phase')
      setDeleting(false)
      setConfirmingDelete(false)
    }
  }

  return (
    <Dialog open={state.open} onOpenChange={onOpenChange}>
      {/* Editing an existing phase: don't auto-focus into the Job field on open — it's a search
          box that opens its own dropdown on focus, which would otherwise pop open unprompted and
          cover the rest of the modal the moment you click a booked phase. Creating a new phase
          keeps the default (jump straight into picking a job when none is locked in yet). */}
      <DialogContent initialFocus={isEdit ? false : undefined}>
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit phase' : 'Add a phase'}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 space-y-3 overflow-y-auto pr-1">
          <div className="space-y-1.5">
            <Label>Job</Label>
            {lockedJobId ? (
              <p className="flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
                <MapPin className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                {job ? jobDisplayName(job) : 'Unknown job'}
              </p>
            ) : (
              <JobPicker jobs={jobs} clients={clients} value={jobId} onChange={setJobId} />
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Work area</Label>
              <Select value={workArea} onValueChange={(v) => v && setWorkArea(v as WorkArea)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {WORK_AREAS.map((wa) => (
                    <SelectItem key={wa} value={wa}>{wa}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Team</Label>
              <Select value={teamId} onValueChange={(v) => setTeamId(v ?? '')}>
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {(v: string | null) => {
                      const t = v ? teams.find((tm) => tm.id === v) : undefined
                      return t ? (
                        <span className="flex items-center gap-2">
                          <TeamColorDot team={t} />
                          {t.name}
                        </span>
                      ) : (
                        'Select a team'
                      )
                    }}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {teams.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      <span className="flex items-center gap-2">
                        <TeamColorDot team={t} />
                        {t.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Start date</Label>
              <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>End date</Label>
              <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>
            <div className="col-span-2 space-y-2 rounded-lg border border-border bg-muted/30 p-3">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                <Checkbox checked={fullJob} onCheckedChange={(v) => handleFullJobChange(v === true)} disabled={!job || jobTargetHours <= 0} />
                This phase is the whole job (100%)
              </label>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Share of the job (%)</Label>
                  <Input
                    type="number"
                    min={0}
                    step="any"
                    placeholder="0"
                    disabled={fullJob || jobTargetHours <= 0}
                    value={percentDraft ?? (sharePercent != null ? String(sharePercent) : '')}
                    onChange={(e) => handlePercentChange(e.target.value)}
                    onBlur={() => setPercentDraft(null)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Phase target hours</Label>
                  <Input
                    type="number"
                    placeholder="0"
                    disabled={fullJob}
                    value={phaseHours}
                    onChange={(e) => {
                      setPhaseHours(e.target.value)
                      setPhaseHoursTouched(true)
                    }}
                  />
                </div>
              </div>
              {job && jobTargetHours > 0 ? (
                <p className={cn('text-xs', totalPercent != null && totalPercent > 100 ? 'text-warning' : 'text-muted-foreground')}>
                  Other phases on this job: {otherPercent}% · This phase: {sharePercent ?? 0}% · Total: {totalPercent ?? sharePercent ?? 0}%
                  {totalPercent != null && totalPercent > 100 && ' — more than the whole job'}
                </p>
              ) : (
                job && <p className="text-xs text-muted-foreground">This job has no target hours yet, so a % can't be worked out — enter the hours directly.</p>
              )}
            </div>
          </div>
          {job && !hasHours && (
            <p className="text-xs text-warning">Enter the phase hours (or tick “whole job”) — a phase with 0 hours counts as $0 on the Scheduler.</p>
          )}
          <p className="text-sm text-muted-foreground">
            Calculated phase value: <span className="font-medium text-foreground">{formatCurrency(previewValue)}</span>
          </p>
          {error && <p className="text-sm text-danger">{error}</p>}
        </div>
        {confirmingDelete ? (
          <div className="flex items-center justify-between gap-3 rounded-md border border-danger/30 bg-danger-bg px-3 py-2.5">
            <span className="text-xs text-danger">Delete this phase? This can't be undone.</span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => setConfirmingDelete(false)} disabled={deleting}>Cancel</Button>
              <Button size="sm" variant="destructive" onClick={handleDelete} disabled={deleting}>
                {deleting ? 'Deleting…' : 'Delete'}
              </Button>
            </div>
          </div>
        ) : (
          <DialogFooter>
            {isEdit && (
              <Button
                variant="ghost"
                className="mr-auto text-danger hover:bg-danger-bg hover:text-danger"
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 /> Delete phase
              </Button>
            )}
            <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button onClick={handleSave} disabled={!canSave || saving}>
              {saving ? 'Saving…' : isEdit ? 'Save changes' : 'Add phase'}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
