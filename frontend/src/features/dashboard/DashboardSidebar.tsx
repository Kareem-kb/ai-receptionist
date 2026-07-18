import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  BarChart3,
  Bot,
  CalendarDays,
  ChevronsUpDown,
  Database,
  LayoutDashboard,
  LogOut,
  Sparkles,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/shared/lib/supabase';
import { Avatar, AvatarFallback } from '@/shared/ui/avatar';
import { Badge } from '@/shared/ui/badge';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from '@/shared/ui/sidebar';

const navigation = [
  { titleKey: 'sidebar.overview', to: '/dashboard', icon: LayoutDashboard, end: true },
  { titleKey: 'sidebar.calendar', to: '/dashboard/calendar', icon: CalendarDays },
  { titleKey: 'sidebar.insights', to: '/dashboard/insights', icon: BarChart3 },
  { titleKey: 'sidebar.catalog', to: '/dashboard/catalog', icon: Database, catalogRole: true },
];

export default function AppSidebar({ session }: { session: Session }) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const isRtl = i18n.dir() === 'rtl';
  const role = String(session.user.app_metadata?.role ?? 'staff');
  const email = session.user.email ?? t('sidebar.unknownUser');
  const canAccessCatalog = role === 'admin' || role === 'clinician';
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    setLogoutError(false);
    const { error } = await supabase.auth.signOut();
    if (error) {
      setLogoutError(true);
      setLoggingOut(false);
    }
  };

  return (
    <Sidebar collapsible="icon" side={isRtl ? 'right' : 'left'} dir={isRtl ? 'rtl' : 'ltr'}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" tooltip={t('sidebar.title')}>
              <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                <Sparkles className="size-4" />
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <h1 className="truncate font-semibold">{t('sidebar.title')}</h1>
                <span className="truncate text-xs text-muted-foreground">{t('sidebar.demoWorkspace')}</span>
              </div>
              <ChevronsUpDown className="ms-auto size-4" />
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>{t('sidebar.workspace')}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {navigation.filter((item) => !item.catalogRole || canAccessCatalog).map((item) => {
                const title = t(item.titleKey);
                const isActive = item.end
                  ? location.pathname === item.to
                  : location.pathname.startsWith(item.to);

                return (
                  <SidebarMenuItem key={item.to}>
                    <SidebarMenuButton
                      render={<NavLink to={item.to} end={item.end} />}
                      isActive={isActive}
                      tooltip={title}
                    >
                      <item.icon />
                      <span>{title}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup className="mt-auto">
          <SidebarGroupLabel>{t('sidebar.activeAgent')}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton tooltip={t('sidebar.bookingAgent')}>
                  <Bot />
                  <span>{t('sidebar.bookingAgent')}</span>
                  <Badge variant="outline" className="ms-auto border-emerald-200 bg-emerald-50 text-emerald-700">
                    {t('common.live')}
                  </Badge>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <div className="flex h-12 items-center gap-2 overflow-hidden rounded-md p-2 group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-0!">
              <Avatar className="size-8 shrink-0 rounded-lg">
                <AvatarFallback className="rounded-lg">{email.slice(0, 2).toUpperCase()}</AvatarFallback>
              </Avatar>
              <div className="grid min-w-0 flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
                <span className="truncate font-medium">{t(`sidebar.roles.${role}`, { defaultValue: t('sidebar.roles.staff') })}</span>
                <span className="truncate text-xs text-muted-foreground">{email}</span>
              </div>
            </div>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton onClick={handleLogout} tooltip={t('sidebar.logout')} disabled={loggingOut} aria-busy={loggingOut}>
              <LogOut />
              <span>{loggingOut ? t('sidebar.loggingOut') : t('sidebar.logout')}</span>
            </SidebarMenuButton>
            {logoutError ? <p role="alert" className="px-2 pt-1 text-xs text-destructive group-data-[collapsible=icon]:hidden">{t('sidebar.logoutError')}</p> : null}
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
