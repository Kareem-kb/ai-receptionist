import { useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { useTranslation } from 'react-i18next';
import { UserPlus } from 'lucide-react';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui/card';
import { Input } from '@/shared/ui/input';
import { Label } from '@/shared/ui/label';
import { HttpError, requestJson } from '@/shared/lib/http';

export default function AdminUsersPage({ session }: { session: Session }) {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [creating, setCreating] = useState(false);
  const [createdEmail, setCreatedEmail] = useState<string | null>(null);
  const [error, setError] = useState<'alreadyExists' | 'generic' | null>(null);

  const createAdmin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreating(true);
    setCreatedEmail(null);
    setError(null);

    try {
      const result = await requestJson<{ id: string; email: string }>(
        '/api/dashboard/admin-users',
        session.access_token,
        { method: 'POST', body: JSON.stringify({ email }) },
      );
      setCreatedEmail(result.email);
      setEmail('');
    } catch (requestError) {
      setError(requestError instanceof HttpError && requestError.status === 409 ? 'alreadyExists' : 'generic');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="max-w-xl">
      <Card>
        <CardHeader>
          <div className="mb-2 flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <UserPlus className="size-5" />
          </div>
          <CardTitle>{t('adminUsers.title')}</CardTitle>
          <CardDescription>{t('adminUsers.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={createAdmin}>
            <div className="grid gap-2">
              <Label htmlFor="admin-email">{t('adminUsers.email')}</Label>
              <Input
                id="admin-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder={t('adminUsers.placeholder')}
              />
            </div>
            {createdEmail ? <p role="status" className="text-sm text-emerald-700">{t('adminUsers.success', { email: createdEmail })}</p> : null}
            {error ? <p role="alert" className="text-sm text-destructive">{t(`adminUsers.${error}`)}</p> : null}
            <Button type="submit" disabled={creating || !email.trim()}>
              <UserPlus />
              {creating ? t('adminUsers.creating') : t('adminUsers.create')}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
