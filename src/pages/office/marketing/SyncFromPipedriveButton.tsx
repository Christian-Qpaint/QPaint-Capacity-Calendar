import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useCrmData } from '@/context/CrmDataContext'
import { useImportProgress } from '@/context/ImportProgressContext'
import { chunkedSyncJobsFromPipedrive, chunkedSyncPipelineDeals, fetchPipelineDealsFromPipedrive, syncFieldOptionsFromPipedrive } from '@/lib/crmSyncRunner'
import { cn } from '@/lib/utils'

// The two Pipedrive pipelines the Marketing report is built from (see marketing-data.mts).
const SALES_PIPEDRIVE_PIPELINE_ID = 2
const JOBS_PIPEDRIVE_PIPELINE_ID = 3

const SYNC_LABEL = 'Sync Marketing from Pipedrive'

/** "Sync from Pipedrive" for the Marketing page. Re-pulls every deal in the Sales and Jobs
 * pipelines — which carries the deal value, status/stage and the Referral Source field the report
 * groups by — using exactly the same chunked runner as the Deals board's Sync button, so a big
 * pipeline is never one long request that can time out. Progress shows in the same pill at the top
 * of the app (ImportProgressIndicator), and keeps running if the user leaves the page. When it
 * finishes, MarketingDataProvider refetches by itself (it watches the same job).
 *
 * Deliberately upsert-only: unlike the Deals board's button this does NOT run the "delete anything
 * that's gone from Pipedrive" step, because deleting jobs (and their schedule + logged hours) is a
 * decision for the Deals page, not a side effect of refreshing a report. */
export function SyncFromPipedriveButton() {
  const { pipelines, refetch: refetchCrm } = useCrmData()
  const { job, runImport } = useImportProgress()
  const [fetching, setFetching] = useState(false)

  const sales = pipelines.find((p) => p.pipedrivePipelineId === SALES_PIPEDRIVE_PIPELINE_ID)
  const jobsPipeline = pipelines.find((p) => p.pipedrivePipelineId === JOBS_PIPEDRIVE_PIPELINE_ID)
  const running = job?.status === 'running'

  async function handleSync() {
    const targets = [sales, jobsPipeline].filter((p): p is NonNullable<typeof p> => !!p)
    if (targets.length === 0) {
      toast.error('The Sales / Jobs pipelines are not set up yet.')
      return
    }
    setFetching(true)
    try {
      // Phase 0 — bring over any Referral Source (and other dropdown) options that were added in
      // Pipedrive, so the deals below get a real label instead of "Other".
      const opts = await syncFieldOptionsFromPipedrive()
      if (opts.added.length > 0 || opts.renamed > 0) {
        toast.success(`New Pipedrive options added: ${opts.added.map((a) => a.label).join(', ') || `${opts.renamed} renamed`}`)
        void refetchCrm()
      }

      // Phase 1 — page every deal down from Pipedrive (500 per request) so the progress bar has a
      // real total before any writing starts.
      const fetched = await Promise.all(targets.map(async (p) => ({ pipeline: p, ...(await fetchPipelineDealsFromPipedrive(p.id)) })))
      const total = fetched.reduce((sum, f) => sum + f.total, 0)

      const started = runImport(SYNC_LABEL, total, async (onProgress) => {
        // Phase 2 — write them in small chunks, one pipeline after the other, reporting a single
        // combined count.
        let done = 0
        let created = 0
        let updated = 0
        for (const { pipeline, deals } of fetched) {
          const base = done
          const report = (completed: number) => onProgress(base + completed)
          const result =
            pipeline.pipedrivePipelineId === JOBS_PIPEDRIVE_PIPELINE_ID
              ? await chunkedSyncJobsFromPipedrive(pipeline.id, deals, report)
              : await chunkedSyncPipelineDeals(pipeline.id, deals, report)
          done += deals.length
          created += result.created
          updated += result.updated
        }
        toast.success(`Marketing sync complete — ${created} new, ${updated} updated`)
        return { imported: created + updated }
      })
      if (!started) toast.error('A sync or import is already running — wait for it to finish first.')
      else toast.success(`Syncing ${total.toLocaleString()} deals from Pipedrive in the background…`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to fetch deals from Pipedrive')
    } finally {
      setFetching(false)
    }
  }

  return (
    <Button
      variant="outline"
      onClick={handleSync}
      disabled={fetching || running}
      title="Pull every Sales and Jobs deal from Pipedrive and refresh its value, status and Referral Source here"
    >
      <RefreshCw className={cn('size-4', (fetching || (running && job?.label === SYNC_LABEL)) && 'animate-spin')} />
      {fetching ? 'Fetching…' : 'Sync from Pipedrive'}
    </Button>
  )
}
