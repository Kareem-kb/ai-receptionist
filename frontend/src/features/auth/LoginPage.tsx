import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Bot, CalendarCheck, CheckCircle2, MailCheck, ShieldCheck, Sparkles } from 'lucide-react';
import { supabase } from '@/shared/lib/supabase';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/shared/ui/card';
import { Input } from '@/shared/ui/input';
import { Label } from '@/shared/ui/label';
import { Separator } from '@/shared/ui/separator';
import { LanguageSwitcher } from '@/i18n/LanguageSwitcher';

export default function Login() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resetMode, setResetMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    document.title = `${t('login.signIn')} | AI Mind`;
  }, [t]);

  useEffect(() => {
    if (new URLSearchParams(location.search).get('passwordUpdated') === '1') {
      setNotice(t('login.passwordUpdated'));
    }
  }, [location.search, t]);

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);
    setNotice(null);

    const { error: loginError } = await supabase.auth.signInWithPassword({ email, password });
    if (loginError) setError(t('login.signInError'));
    else navigate('/dashboard');
    setLoading(false);
  };

  const handlePasswordReset = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const normalizedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError(t('login.validEmailRequired'));
      return;
    }

    setLoading(true);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setLoading(false);
    if (resetError) {
      setError(t('login.resetError'));
      return;
    }
    setNotice(t('login.resetSent'));
  };

  return (
    <main className="relative grid min-h-svh bg-muted/30 lg:grid-cols-2">
      <div className="absolute end-4 top-4 z-10 sm:end-8 sm:top-8"><LanguageSwitcher /></div>
      <section className="hidden bg-sidebar p-10 lg:flex lg:flex-col lg:justify-between ltr:border-r rtl:border-l">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground"><Sparkles className="size-5" /></div>
          <div><p className="font-semibold">AI Mind</p><p className="text-xs text-muted-foreground">{t('login.tagline')}</p></div>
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
            <div className="mb-4 flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground lg:hidden"><Sparkles className="size-5" /></div>
            <CardTitle className="text-2xl">{resetMode ? t('login.resetTitle') : t('login.welcome')}</CardTitle>
            <CardDescription>{resetMode ? t('login.resetDescription') : t('login.signInDescription')}</CardDescription>
          </CardHeader>
          <form onSubmit={resetMode ? handlePasswordReset : handleLogin} noValidate>
            <CardContent className="space-y-5">
              <div className="grid gap-2"><Label htmlFor="email">{t('login.email')}</Label><Input id="email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="admin@clinic.com" autoComplete="email" dir="ltr" /></div>
              {!resetMode ? <div className="grid gap-2"><div className="flex items-center justify-between"><Label htmlFor="password">{t('login.password')}</Label><Button type="button" variant="link" size="sm" onClick={() => { setResetMode(true); setError(null); setNotice(null); }}>{t('login.forgotPassword')}</Button></div><Input id="password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder={t('login.passwordPlaceholder')} autoComplete="current-password" /></div> : null}
              {error ? <div role="alert" className="rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">{error}</div> : null}
              {notice ? <div role="status" className="flex gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"><MailCheck className="mt-0.5 size-4 shrink-0" />{notice}</div> : null}
              <Button type="submit" size="lg" className="w-full" disabled={loading}>{loading ? (resetMode ? t('login.sendingReset') : t('login.signingIn')) : (resetMode ? t('login.sendReset') : t('login.signIn'))}{!loading && !resetMode ? <ArrowRight className="rtl:rotate-180" data-icon="inline-end" /> : null}</Button>
              {resetMode ? <Button type="button" variant="ghost" className="w-full" onClick={() => { setResetMode(false); setError(null); setNotice(null); }}><ArrowLeft className="rtl:rotate-180" data-icon="inline-start" />{t('login.backToSignIn')}</Button> : null}
            </CardContent>
          </form>
          <Separator />
          <CardFooter className="justify-center border-0 bg-transparent text-xs text-muted-foreground">{t('login.authorizedOnly')}</CardFooter>
        </Card>
      </section>
    </main>
  );
}
