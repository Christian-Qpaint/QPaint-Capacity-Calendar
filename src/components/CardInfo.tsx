import type { ReactNode } from 'react'
import { Info } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

/** The small (i) button on a summary card: click it for a plain-English explanation of how that
 * number is worked out, with the figures behind it for what's currently in view. */
export function CardInfo({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`How "${title}" is calculated`}
        className={cn(
          'ml-auto flex size-6 shrink-0 items-center justify-center self-start rounded-full text-muted-foreground transition hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10',
          className,
        )}
      >
        <Info className="size-4" />
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[75vh] w-[min(26rem,92vw)] space-y-3 overflow-y-auto p-4 text-sm">
        <p className="text-sm font-semibold">How “{title}” is calculated</p>
        {children}
      </PopoverContent>
    </Popover>
  )
}

export function InfoSection({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{heading}</p>
      <div className="space-y-1.5 text-[13px] leading-relaxed text-foreground/90">{children}</div>
    </div>
  )
}
