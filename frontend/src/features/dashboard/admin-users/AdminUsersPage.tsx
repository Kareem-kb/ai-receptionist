import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { useTranslation } from 'react-i18next';
import { RefreshCw, UserPlus, Users } from 'lucide-react';
import { getFormattingLocale } from '@/i18n';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui/card';
import { Input } from '@/shared/ui/input';
import { Label } from '@/shared/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select';
import { Skeleton } from '@/shared/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table';
import { HttpError, requestJson } from '@/shared/lib/http';

type DashboardRole = 'owner' | 'administrator' | 'manager';

type DashboardUser = {
  id: string;
  email: string | null;
  role: DashboardRole;
  createdAt: string;
  lastSignInAt: string | null;
  status: 'active' | 'blocked' | 'never_signed_in';
};

export default function AdminUsersPage({ session }: { session: Session }) {
  const { t, i18n } = useTranslation();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<DashboardRole>('manager');
  const [creating, setCreating] = useState(false);
  const [createdEmail, setCreatedEmail] = useState<string | null>(null);
  const [error, setError] = useState<'alreadyExists' | 'generic' | null>(null);
  const [users, setUsers] = useState<DashboardUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [listError, setListError] = useState<number | 'unknown' | null>(null);
  const locale = getFormattingLocale(i18n.language);

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    setListError(null);
    try {
      const result = await requestJson<{ users: DashboardUser[] }>(
        '/api/dashboard/admin-users',
        session.access_token,
      );
      setUsers(result.users);
    } catch (requestError) {
      setListError(requestError instanceof HttpError ? requestError.status : 'unknown');
    } finally {
      setLoadingUsers(false);
    }
  }, [session.access_token]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const formatDate = (value: string) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return t('adminUsers.unknownDate');
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date);
  };

  const createDashboardUser = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreating(true);
    setCreatedEmail(null);
    setError(null);

    try {
      const result = await requestJson<{ id: string; email: string }>(
        '/api/dashboard/admin-users',
        session.access_token,
        { method: 'POST', body: JSON.stringify({ email, role }) },
      );
      setCreatedEmail(result.email);
      setEmail('');
      setRole('manager');
      void loadUsers();
    } catch (requestError) {
      setError(requestError instanceof HttpError && requestError.status === 409 ? 'alreadyExists' : 'generic');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="max-w-5xl space-y-6">
      <Card>
        <CardHeader>
          <div className="mb-2 flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <UserPlus className="size-5" />
          </div>
          <CardTitle>{t('adminUsers.title')}</CardTitle>
          <CardDescription>{t('adminUsers.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={createDashboardUser}>
            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_12rem]">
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
              <div className="grid gap-2">
                <Label htmlFor="admin-role">{t('adminUsers.role')}</Label>
                <Select value={role} onValueChange={(value) => setRole(value as DashboardRole)}>
                  <SelectTrigger id="admin-role" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="owner">{t('adminUsers.roles.owner')}</SelectItem>
                    <SelectItem value="administrator">{t('adminUsers.roles.administrator')}</SelectItem>
                    <SelectItem value="manager">{t('adminUsers.roles.manager')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {createdEmail ? <p role="status" className="text-sm text-emerald-700">{t('adminUsers.success', { email: createdEmail })}</p> : null}
            {error ? <p role="alert" className="text-sm text-destructive">{t(`adminUsers.${error}`)}</p> : null}
            <Button type="submit" disabled={creating || !email.trim()}>
              <UserPlus />
              {creating ? t('adminUsers.creating') : t('adminUsers.create')}
            </Button>
          </form>
        </CardContent>
        <CardHeader className="mt-2 flex-row items-start justify-between gap-4 border-t pt-6">
          <div className="space-y-1.5">
            <div className="mb-2 flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Users className="size-5" />
            </div>
            <CardTitle>{t('adminUsers.listTitle')}</CardTitle>
            <CardDescription>
              {t('adminUsers.listDescription', {
                count: new Intl.NumberFormat(locale).format(users.length),
              })}
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t('adminUsers.refresh')}
            disabled={loadingUsers}
            onClick={() => void loadUsers()}
          >
            <RefreshCw className={loadingUsers ? 'animate-spin' : undefined} />
          </Button>
        </CardHeader>
        <CardContent>
          {loadingUsers ? (
            <div className="space-y-3" aria-label={t('adminUsers.loading')}>
              {Array.from({ length: 3 }).map((_, index) => (
                <Skeleton key={index} className="h-10 w-full" />
              ))}
            </div>
          ) : listError ? (
            <div data-http-status={listError} role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4">
              <p className="text-sm text-destructive">
                {t(listError === 503
                  ? 'adminUsers.listNotConfigured'
                  : listError === 403
                    ? 'adminUsers.listForbidden'
                    : 'adminUsers.listError')}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => void loadUsers()}>
                {t('common.tryAgain')}
              </Button>
            </div>
          ) : users.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              {t('adminUsers.empty')}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-start">{t('adminUsers.email')}</TableHead>
                  <TableHead className="text-start">{t('adminUsers.role')}</TableHead>
                  <TableHead className="text-start">{t('adminUsers.status')}</TableHead>
                  <TableHead className="text-start">{t('adminUsers.createdAt')}</TableHead>
                  <TableHead className="text-start">{t('adminUsers.lastSignIn')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((user) => (
                  <TableRow key={user.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <span>{user.email ?? t('adminUsers.noEmail')}</span>
                        {user.id === session.user.id ? <Badge variant="outline">{t('adminUsers.currentUser')}</Badge> : null}
                      </div>
                    </TableCell>
                    <TableCell><Badge variant="secondary">{t(`adminUsers.roles.${user.role}`)}</Badge></TableCell>
                    <TableCell>
                      <Badge variant={user.status === 'blocked' ? 'destructive' : 'outline'}>
                        {t(`adminUsers.statuses.${user.status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell>{formatDate(user.createdAt)}</TableCell>
                    <TableCell>{user.lastSignInAt ? formatDate(user.lastSignInAt) : t('adminUsers.never')}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
