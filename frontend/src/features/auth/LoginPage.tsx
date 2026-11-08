import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Bot, CalendarCheck, CheckCircle2, ShieldCheck, Sparkles } from 'lucide-react';
import { supabase } from '@/shared/lib/supabase';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui/card';
import { Input } from '@/shared/ui/input';
import { Label } from '@/shared/ui/label';
import { PasswordInput } from '@/shared/ui/password-input';
import { LanguageSwitcher } from '@/i18n/LanguageSwitcher';

type LoginMessageKey =
  | 'login.passwordUpdated'
  | 'login.resetError'
  | 'login.resetSent'
  | 'login.signInError'
  | 'login.validEmailRequired';

export default function Login() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<LoginMessageKey | null>(null);
  const [notice, setNotice] = useState<LoginMessageKey | null>(null);
  const [resetMode, setResetMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    document.title = `${t('login.signIn')} | AI Receptionist`;
  }, [t]);

  useEffect(() => {
    if (new URLSearchParams(location.search).get('passwordUpdated') === '1') {
      setNotice('login.passwordUpdated');
    }
  }, [location.search]);

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);
    setNotice(null);

    const { error: loginError } = await supabase.auth.signInWithPassword({ email, password });
    if (loginError) setError('login.signInError');
    else navigate('/dashboard');
    setLoading(false);
  };

  const handlePasswordReset = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const normalizedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError('login.validEmailRequired');
      return;
    }

    setLoading(true);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setLoading(false);
    if (resetError) {
      setError('login.resetError');
      return;
    }
    setNotice('login.resetSent');
  };

  return (
    <main className="relative grid min-h-svh bg-muted/30 lg:grid-cols-2">
      <section className="hidden bg-sidebar p-10 lg:flex lg:flex-col lg:justify-between ltr:border-r rtl:border-l">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground"><Sparkles className="size-5" /></div>
          <div><p className="font-semibold">AI Receptionist</p><p className="text-xs text-muted-foreground">{t('login.tagline')}</p></div>
        </div>

        <div className="max-w-xl">
          <Badge variant="outline" className="mb-6">{t('login.badge')}</Badge>
          <h1 className="text-4xl font-semibold tracking-tight xl:text-5xl">{t('login.title')}</h1>
          <p className="mt-5 max-w-lg text-lg text-muted-foreground">{t('login.description')}</p>
          <div className="mt-10 grid gap-4 sm:grid-cols-3">
            {[['24/7', t('login.customerResponse'), Bot], [t('common.live'), t('login.schedulingData'), CalendarCheck], [t('login.secure'), t('login.staffAccess'), ShieldCheck]].map(([value, label, Icon]) => {
              const IconComponent = Icon as typeof Bot;
              return <Card key={label as string} size="sm"><CardHeader><IconComponent className="size-5 text-primary" /><CardTitle className="mt-3 text-xl">{value as string}</CardTitle><CardDescription>{label as string}</CardDescription></CardHeader></Card>;
            })}
          </div>
        </div>

        <p className="flex items-center gap-2 text-sm text-muted-foreground"><CheckCircle2 className="size-4 text-emerald-600" /> {t('login.agentOnline')}</p>
      </section>

      <section className="flex items-center justify-center p-4 sm:p-8">
        <Card className="w-full max-w-md shadow-sm">
          <CardHeader>
            <div className="mb-2 flex items-center justify-between">
              <div className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground lg:hidden"><Sparkles className="size-5" /></div>
              <div className="ms-auto"><LanguageSwitcher /></div>
            </div>
            <CardTitle className="text-2xl">{resetMode ? t('login.resetTitle') : t('login.welcome')}</CardTitle>
            {resetMode ? <CardDescription>{t('login.resetDescription')}</CardDescription> : null}
          </CardHeader>
          <form onSubmit={resetMode ? handlePasswordReset : handleLogin} noValidate>
            <CardContent className="space-y-5">
              <div className="grid gap-2"><Label htmlFor="email">{t('login.email')}</Label><Input id="email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="admin@clinic.com" autoComplete="email" /></div>
              {!resetMode ? <div className="grid gap-2"><div className="flex items-center justify-between"><Label htmlFor="password">{t('login.password')}</Label><Button type="button" variant="link" size="sm" onClick={() => { setResetMode(true); setError(null); setNotice(null); }}>{t('login.forgotPassword')}</Button></div><PasswordInput id="password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder={t('login.passwordPlaceholder')} autoComplete="current-password" showLabel={t('login.showPassword')} hideLabel={t('login.hidePassword')} /></div> : null}
              {error ? <div role="alert" className="text-sm text-destructive">{t(error)}</div> : null}
              {notice ? <div role="status" className="text-sm text-emerald-700">{t(notice)}</div> : null}
              <Button type="submit" size="lg" className="w-full" disabled={loading}>{loading ? (resetMode ? t('login.sendingReset') : t('login.signingIn')) : (resetMode ? t('login.sendReset') : t('login.signIn'))}</Button>
              {resetMode ? <Button type="button" variant="ghost" className="w-full" onClick={() => { setResetMode(false); setError(null); setNotice(null); }}><ArrowLeft className="rtl:rotate-180" data-icon="inline-start" />{t('login.backToSignIn')}</Button> : null}
            </CardContent>
          </form>
        </Card>
      </section>
    </main>
  );
}
