import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/shared/lib/supabase';
import LoginPage from '@/features/auth/LoginPage';
import DashboardLayout from '@/features/dashboard/DashboardLayout';
import ChatWidgetPage from '@/features/chat-widget/ChatWidgetPage';

function App() {
  const { t } = useTranslation();
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });

    return () => subscription.unsubscribe();
  }, []);

  if (loading) {
    return <div className="flex min-h-screen items-center justify-center bg-background text-foreground">{t('common.loading')}</div>;
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/chat" element={<ChatWidgetPage />} />
        <Route 
          path="/login" 
          element={!session ? <LoginPage /> : <Navigate to="/dashboard" replace />} 
        />
        <Route 
          path="/dashboard/*" 
          element={session ? <DashboardLayout session={session} /> : <Navigate to="/login" replace />} 
        />
        <Route path="*" element={<Navigate to={session ? "/dashboard" : "/login"} replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
