import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '@/shared/ui/skeleton';

function LoadingStatus({ label }: { label: string }) {
  return <span className="sr-only" role="status">{label}</span>;
}

function LoginSkeleton({ label }: { label: string }) {
  return (
    <main className="grid min-h-svh bg-muted/30 lg:grid-cols-2" aria-busy="true">
      <LoadingStatus label={label} />
      <section className="hidden bg-sidebar p-10 lg:flex lg:flex-col lg:justify-between ltr:border-r rtl:border-l">
        <div className="flex items-center gap-3">
          <Skeleton className="size-10 rounded-xl" />
          <div className="space-y-2"><Skeleton className="h-4 w-24" /><Skeleton className="h-3 w-32" /></div>
        </div>
        <div className="max-w-xl space-y-6">
          <Skeleton className="h-6 w-32 rounded-full" />
          <div className="space-y-3"><Skeleton className="h-12 w-full max-w-lg" /><Skeleton className="h-12 w-4/5" /></div>
          <div className="grid grid-cols-3 gap-4">{Array.from({ length: 3 }).map((_, index) => <Skeleton key={index} className="h-36 rounded-xl" />)}</div>
        </div>
        <Skeleton className="h-4 w-44" />
      </section>
      <section className="flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md rounded-xl border bg-card p-6 shadow-sm">
          <Skeleton className="mb-6 size-10 rounded-xl lg:hidden" />
          <Skeleton className="h-7 w-44" />
          <Skeleton className="mt-3 h-4 w-64 max-w-full" />
          <div className="mt-8 space-y-5">
            <div className="space-y-2"><Skeleton className="h-4 w-20" /><Skeleton className="h-10 w-full" /></div>
            <div className="space-y-2"><Skeleton className="h-4 w-24" /><Skeleton className="h-10 w-full" /></div>
            <Skeleton className="h-11 w-full" />
          </div>
        </div>
      </section>
    </main>
  );
}

function DashboardSkeleton({ label }: { label: string }) {
  return (
    <main className="flex min-h-svh bg-background" aria-busy="true">
      <LoadingStatus label={label} />
      <aside className="hidden w-64 shrink-0 border-e bg-sidebar p-4 md:block">
        <div className="flex items-center gap-3 py-2"><Skeleton className="size-9 rounded-lg" /><div className="space-y-2"><Skeleton className="h-4 w-24" /><Skeleton className="h-3 w-32" /></div></div>
        <div className="mt-8 space-y-3">{Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-9 w-full" />)}</div>
      </aside>
      <section className="min-w-0 flex-1">
        <header className="flex h-16 items-center gap-3 border-b px-4 lg:px-6"><Skeleton className="size-8" /><div className="space-y-2"><Skeleton className="h-4 w-36" /><Skeleton className="hidden h-3 w-56 sm:block" /></div></header>
        <div className="grid gap-4 p-4 sm:grid-cols-2 lg:p-6 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-36 rounded-xl" />)}
          <Skeleton className="h-72 rounded-xl sm:col-span-2 xl:col-span-3" />
          <Skeleton className="h-72 rounded-xl" />
        </div>
      </section>
    </main>
  );
}

export function RouteSkeleton() {
  const { pathname } = useLocation();
  const { t } = useTranslation();
  const label = t('common.loading');

  if (pathname.startsWith('/dashboard')) return <DashboardSkeleton label={label} />;
  return <LoginSkeleton label={label} />;
}

export function DashboardContentSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true">
      <LoadingStatus label={t('common.loading')} />
      {Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-36 rounded-xl" />)}
      <Skeleton className="h-72 rounded-xl sm:col-span-2 xl:col-span-3" />
      <Skeleton className="h-72 rounded-xl" />
    </div>
  );
}
