import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Bot, CalendarCheck, CheckCircle2, ShieldCheck, Sparkles } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';

export default function Login() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [hasError, setHasError] = useState(false);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    document.title = `${t('login.signIn')} | AI Mind`;
  }, [t]);

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setHasError(false);

    const { error: loginError } = await supabase.auth.signInWithPassword({ email, password });
    if (loginError) setHasError(true);
    else navigate('/dashboard');
    setLoading(false);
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
            <CardTitle className="text-2xl">{t('login.welcome')}</CardTitle>
            <CardDescription>{t('login.signInDescription')}</CardDescription>
          </CardHeader>
          <form onSubmit={handleLogin}>
            <CardContent className="space-y-5">
              <div className="grid gap-2"><Label htmlFor="email">{t('login.email')}</Label><Input id="email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="admin@clinic.com" autoComplete="email" dir="ltr" /></div>
              <div className="grid gap-2"><div className="flex items-center justify-between"><Label htmlFor="password">{t('login.password')}</Label><Button type="button" variant="link" size="sm">{t('login.forgotPassword')}</Button></div><Input id="password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder={t('login.passwordPlaceholder')} autoComplete="current-password" /></div>
              {hasError ? <div className="rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">{t('login.signInError')}</div> : null}
              <Button type="submit" size="lg" className="w-full" disabled={loading}>{loading ? t('login.signingIn') : t('login.signIn')}{!loading ? <ArrowRight className="rtl:rotate-180" data-icon="inline-end" /> : null}</Button>
            </CardContent>
          </form>
          <Separator />
          <CardFooter className="justify-center border-0 bg-transparent text-xs text-muted-foreground">{t('login.authorizedOnly')}</CardFooter>
        </Card>
      </section>
    </main>
  );
}
