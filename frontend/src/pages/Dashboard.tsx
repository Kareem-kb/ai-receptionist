import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Routes, Route } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import { Users, CalendarCheck, TrendingUp } from 'lucide-react';
import DoctorWorkloadChart from '../components/DoctorWorkloadChart';
import type { DoctorStat } from '../components/DoctorWorkloadChart';
import RecentAppointmentsTable from '../components/RecentAppointmentsTable';
import type { Appointment } from '../components/RecentAppointmentsTable';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

interface DashboardProps {
  session: Session;
}

export default function Dashboard({ session }: DashboardProps) {
  const [kpis, setKpis] = useState<Record<string, number> | null>(null);

  const [recentAppointments, setRecentAppointments] = useState<Appointment[]>([]);
  const [doctorStats, setDoctorStats] = useState<DoctorStat[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const headers = {
          Authorization: `Bearer ${session.access_token}`,
        };

        const [kpiRes, apptsRes, statsRes] = await Promise.all([
          fetch('/api/dashboard/kpis', { headers }),
          fetch('/api/dashboard/recent-appointments', { headers }),
          fetch('/api/dashboard/doctor-stats', { headers }),
        ]);

        if (kpiRes.ok && apptsRes.ok && statsRes.ok) {
          setKpis(await kpiRes.json());
          setRecentAppointments(await apptsRes.json());
          setDoctorStats(await statsRes.json());
        } else {
          console.error('Failed to fetch dashboard data');
        }
      } catch (err) {
        console.error('Error fetching data:', err);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [session]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <Sidebar />
      <div className="ml-64 p-8">
        <Routes>
          <Route path="/" element={
            <>
              <header className="mb-8">
                <h1 className="text-3xl font-bold tracking-tight">Overview</h1>
                <p className="text-muted-foreground mt-1">Welcome back, Admin</p>
              </header>

              {loading ? (
                <div className="text-muted-foreground">Loading dashboard...</div>
              ) : (
                <div className="space-y-8">
                  {/* KPI Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    <Card>
                      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground">Appointments Today</CardTitle>
                        <div className="p-2 bg-primary/10 text-primary rounded-lg">
                          <CalendarCheck size={20} />
                        </div>
                      </CardHeader>
                      <CardContent>
                        <div className="text-3xl font-bold">{kpis?.appointmentsToday}</div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground">Conversion Rate</CardTitle>
                        <div className="p-2 bg-primary/10 text-primary rounded-lg">
                          <TrendingUp size={20} />
                        </div>
                      </CardHeader>
                      <CardContent>
                        <div className="text-3xl font-bold">{kpis?.conversionRate}%</div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                        <CardTitle className="text-sm font-medium text-muted-foreground">Unique Patients</CardTitle>
                        <div className="p-2 bg-primary/10 text-primary rounded-lg">
                          <Users size={20} />
                        </div>
                      </CardHeader>
                      <CardContent>
                        <div className="text-3xl font-bold">{kpis?.uniquePatients}</div>
                      </CardContent>
                    </Card>
                  </div>

                  <div className="flex flex-col gap-8">
                    <DoctorWorkloadChart data={doctorStats} />
                    <RecentAppointmentsTable appointments={recentAppointments} />
                  </div>
                </div>
              )}
            </>
          } />
          <Route path="*" element={
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <h2 className="text-3xl font-bold mb-2">Page Not Found</h2>
              <p className="text-muted-foreground">The page you are looking for doesn't exist or has been removed.</p>
            </div>
          } />
        </Routes>
      </div>
    </div>
  );
}
