import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes, useSearchParams } from 'react-router-dom'
import { OfficeLayout } from '@/components/layout/OfficeLayout'
import { FieldLayout } from '@/components/layout/FieldLayout'
import { RequireAuth, RequirePermission } from '@/components/RouteGuards'
import { usePermissions } from '@/context/PermissionsContext'
import { Login } from '@/pages/Login'
import { AcceptInvite } from '@/pages/AcceptInvite'
import { PageLoadingSkeleton } from '@/components/PageLoadingSkeleton'

// Every app page is its own JS chunk, fetched the first time you open it — the first load only pulls
// the shell + the page you land on instead of the whole app (and heavy libs like the charts and the
// Excel reader only load on the pages that use them).
const CapacityBoard = lazy(() => import('@/pages/office/CapacityBoard').then((m) => ({ default: m.CapacityBoard })))
const TargetHistory = lazy(() => import('@/pages/office/TargetHistory').then((m) => ({ default: m.TargetHistory })))
const JobsList = lazy(() => import('@/pages/office/JobsList').then((m) => ({ default: m.JobsList })))
const JobPhaseScheduling = lazy(() => import('@/pages/office/JobPhaseScheduling').then((m) => ({ default: m.JobPhaseScheduling })))
const ResourceCalendar = lazy(() => import('@/pages/office/ResourceCalendar').then((m) => ({ default: m.ResourceCalendar })))
const SalesAvailability = lazy(() => import('@/pages/office/SalesAvailability').then((m) => ({ default: m.SalesAvailability })))
const Workforce = lazy(() => import('@/pages/office/Workforce').then((m) => ({ default: m.Workforce })))
const Settings = lazy(() => import('@/pages/office/Settings').then((m) => ({ default: m.Settings })))
const MarketingDashboard = lazy(() => import('@/pages/office/marketing/MarketingDashboard').then((m) => ({ default: m.MarketingDashboard })))
const AdsManagement = lazy(() => import('@/pages/office/marketing/AdsManagement').then((m) => ({ default: m.AdsManagement })))
const FinanceOverview = lazy(() => import('@/pages/office/FinanceOverview').then((m) => ({ default: m.FinanceOverview })))
const CrmBoard = lazy(() => import('@/pages/office/deals/CrmBoard').then((m) => ({ default: m.CrmBoard })))
const CrmConfig = lazy(() => import('@/pages/office/deals/CrmConfig').then((m) => ({ default: m.CrmConfig })))
const LogHours = lazy(() => import('@/pages/field/LogHours').then((m) => ({ default: m.LogHours })))
const UpdateProgress = lazy(() => import('@/pages/field/UpdateProgress').then((m) => ({ default: m.UpdateProgress })))
const CrewProduction = lazy(() => import('@/pages/field/CrewProduction').then((m) => ({ default: m.CrewProduction })))
const FieldHome = lazy(() => import('@/pages/field/FieldHome').then((m) => ({ default: m.FieldHome })))

// The old combined Settings page lived at /setup: crews/contractors/workers moved to /workforce,
// accounts (?tab=users / invites) to /settings — keep old links and bookmarks working.
function SetupRedirect() {
  const [searchParams] = useSearchParams()
  const tab = searchParams.get('tab')
  if (tab === 'users' || tab === 'invites') return <Navigate to={`/settings?tab=${tab}`} replace />
  return <Navigate to="/workforce" replace />
}

function RoleHome() {
  const { hasPermission } = usePermissions()
  if (hasPermission('production.view')) return <Navigate to="/capacity" replace />
  if (hasPermission('crm.view')) return <Navigate to="/deals" replace />
  if (hasPermission('jobs.view')) return <Navigate to="/jobs" replace />
  if (hasPermission('scheduler.view')) return <Navigate to="/calendar" replace />
  if (hasPermission('sales.view_availability')) return <Navigate to="/sales" replace />
  if (hasPermission('marketing.view')) return <Navigate to="/marketing" replace />
  // Crew Leaders have no other permission above (no office/CRM/marketing access) and no longer
  // have field.log_hours either — their only Field page is their restricted Production view.
  if (hasPermission('field.view_production')) return <Navigate to="/my-production" replace />
  return <Navigate to="/field-home" replace />
}

function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/accept-invite" element={<AcceptInvite />} />

      <Route element={<RequireAuth />}>
        <Route path="/" element={<RoleHome />} />

        <Route element={<OfficeLayout />}>
          <Route element={<RequirePermission permissionKey="production.view" />}>
            <Route path="/capacity" element={<Suspense fallback={<PageLoadingSkeleton />}><CapacityBoard /></Suspense>} />
            <Route path="/capacity/history" element={<Suspense fallback={<PageLoadingSkeleton />}><TargetHistory /></Suspense>} />
          </Route>

          <Route element={<RequirePermission permissionKey="jobs.view" />}>
            <Route path="/jobs" element={<Suspense fallback={<PageLoadingSkeleton />}><JobsList /></Suspense>} />
            <Route path="/jobs/:jobId" element={<Suspense fallback={<PageLoadingSkeleton />}><JobPhaseScheduling /></Suspense>} />
          </Route>

          <Route element={<RequirePermission permissionKey="crm.view" />}>
            <Route path="/deals" element={<Suspense fallback={<PageLoadingSkeleton />}><CrmBoard /></Suspense>} />
            <Route element={<RequirePermission permissionKey="crm.manage_config" />}>
              <Route path="/deals/config" element={<Suspense fallback={<PageLoadingSkeleton />}><CrmConfig /></Suspense>} />
            </Route>
          </Route>

          <Route element={<RequirePermission permissionKey="scheduler.view" />}>
            <Route path="/calendar" element={<Suspense fallback={<PageLoadingSkeleton />}><ResourceCalendar /></Suspense>} />
          </Route>

          <Route element={<RequirePermission permissionKey="sales.view_availability" />}>
            <Route path="/sales" element={<Suspense fallback={<PageLoadingSkeleton />}><SalesAvailability /></Suspense>} />
          </Route>

          <Route element={<RequirePermission permissionKey="workforce.view" />}>
            <Route path="/workforce" element={<Suspense fallback={<PageLoadingSkeleton />}><Workforce /></Suspense>} />
          </Route>

          <Route element={<RequirePermission permissionKey="settings.manage_users" />}>
            <Route path="/settings" element={<Suspense fallback={<PageLoadingSkeleton />}><Settings /></Suspense>} />
          </Route>

          <Route path="/setup" element={<SetupRedirect />} />

          <Route element={<RequirePermission permissionKey="marketing.view" />}>
            <Route path="/marketing" element={<Suspense fallback={<PageLoadingSkeleton />}><MarketingDashboard /></Suspense>} />
          </Route>

          <Route element={<RequirePermission permissionKey="marketing.ads_management" />}>
            <Route path="/marketing/ads-management" element={<Suspense fallback={<PageLoadingSkeleton />}><AdsManagement /></Suspense>} />
          </Route>

          <Route element={<RequirePermission permissionKey="finance.view" />}>
            <Route path="/finance" element={<Suspense fallback={<PageLoadingSkeleton />}><FinanceOverview /></Suspense>} />
          </Route>
        </Route>

        <Route element={<FieldLayout />}>
          <Route path="/field-home" element={<Suspense fallback={<PageLoadingSkeleton />}><FieldHome /></Suspense>} />
          <Route element={<RequirePermission permissionKey="field.log_hours" />}>
            <Route path="/log-hours" element={<Suspense fallback={<PageLoadingSkeleton />}><LogHours /></Suspense>} />
          </Route>
          <Route element={<RequirePermission permissionKey="field.update_progress" />}>
            <Route path="/update-progress" element={<Suspense fallback={<PageLoadingSkeleton />}><UpdateProgress /></Suspense>} />
          </Route>
          <Route element={<RequirePermission permissionKey="field.view_production" />}>
            <Route path="/my-production" element={<Suspense fallback={<PageLoadingSkeleton />}><CrewProduction /></Suspense>} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default App
