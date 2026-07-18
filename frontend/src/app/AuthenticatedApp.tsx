import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Session } from '@supabase/supabase-js';
import { frontendConfigurationError, supabase } from '@/shared/lib/supabase';
import FullPageMessage from './FullPageMessage';
import { RouteSkeleton } from './PageSkeleton';

const LoginPage = lazy(() => import('@/features/auth/LoginPage'));
const ResetPasswordPage = lazy(() => import('@/features/auth/ResetPasswordPage'));
const DashboardLayout = lazy(() => import('@/features/dashboard/DashboardLayout'));

export default function AuthenticatedApp() {
  const { t } = useTranslation();
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(false);

  useEffect(() => {
    if (frontendConfigurationError) return;
    let active = true;
    void supabase.auth.getSession()
      .then(({ data: { session: currentSession }, error }) => {
        if (error) throw error;
        if (!active) return;
        setSession(currentSession);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setAuthError(true);
        setLoading(false);
      });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, currentSession) => {
      setSession(currentSession);
      setAuthError(false);
      setLoading(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  if (frontendConfigurationError) {
    return <FullPageMessage title={t('common.configurationError')} description={t('common.configurationErrorDescription')} />;
  }
  if (loading) return <RouteSkeleton />;
  if (authError) {
    return <FullPageMessage title={t('common.authUnavailable')} description={t('common.authUnavailableDescription')} action={{ label: t('common.tryAgain'), onClick: () => window.location.reload() }} />;
  }

  return (
    <Suspense fallback={<RouteSkeleton />}>
      <Routes>
        <Route path="/login" element={!session ? <LoginPage /> : <Navigate to="/dashboard" replace />} />
        <Route path="/reset-password" element={<ResetPasswordPage session={session} />} />
        <Route path="/dashboard/*" element={session ? <DashboardLayout session={session} /> : <Navigate to="/login" replace />} />
        <Route path="*" element={<Navigate to={session ? '/dashboard' : '/login'} replace />} />
      </Routes>
    </Suspense>
  );
}
