import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Routes, Route } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import { Users, CalendarCheck, TrendingUp } from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
} from 'recharts';

interface DashboardProps {
  session: Session;
}

interface Appointment {
  id: string;
  patient_name: string;
  patient_phone: string;
  start_time: string;
  status: string;
  visit_reason: string;
  doctor_name: string;
}

interface DoctorStat {
  name: string;
  department: string;
  appointment_count: number;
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
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900">
      <Sidebar />
      <div className="ml-64 p-8">
        <Routes>
          <Route path="/" element={
            <>
              <header className="mb-8">
                <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Overview</h1>
                <p className="text-slate-500 dark:text-slate-400">Welcome back, Admin</p>
              </header>

              {loading ? (
                <div className="text-slate-600 dark:text-slate-400">Loading dashboard...</div>
              ) : (
                <div className="space-y-8">
                  {/* KPI Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    <div className="bg-white dark:bg-slate-800 p-6 rounded-xl shadow-sm border border-slate-100 dark:border-slate-700">
                      <div className="flex items-center justify-between pb-4">
                        <h3 className="text-slate-500 dark:text-slate-400 font-medium">Appointments Today</h3>
                        <div className="p-2 bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 rounded-lg">
                          <CalendarCheck size={20} />
                        </div>
                      </div>
                      <p className="text-3xl font-bold text-slate-900 dark:text-white">{kpis?.appointmentsToday}</p>
                    </div>

                    <div className="bg-white dark:bg-slate-800 p-6 rounded-xl shadow-sm border border-slate-100 dark:border-slate-700">
                      <div className="flex items-center justify-between pb-4">
                        <h3 className="text-slate-500 dark:text-slate-400 font-medium">Conversion Rate</h3>
                        <div className="p-2 bg-green-50 dark:bg-green-900/30 text-green-600 dark:text-green-400 rounded-lg">
                          <TrendingUp size={20} />
                        </div>
                      </div>
                      <p className="text-3xl font-bold text-slate-900 dark:text-white">{kpis?.conversionRate}%</p>
                    </div>

                    <div className="bg-white dark:bg-slate-800 p-6 rounded-xl shadow-sm border border-slate-100 dark:border-slate-700">
                      <div className="flex items-center justify-between pb-4">
                        <h3 className="text-slate-500 dark:text-slate-400 font-medium">Unique Patients</h3>
                        <div className="p-2 bg-purple-50 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400 rounded-lg">
                          <Users size={20} />
                        </div>
                      </div>
                      <p className="text-3xl font-bold text-slate-900 dark:text-white">{kpis?.uniquePatients}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                    {/* Doctor Stats Chart */}
                    <div className="bg-white dark:bg-slate-800 p-6 rounded-xl shadow-sm border border-slate-100 dark:border-slate-700">
                      <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-6">Doctor Workload</h3>
                      <div className="h-[300px]">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={doctorStats}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#334155" />
                            <XAxis dataKey="name" stroke="#94a3b8" fontSize={12} tickLine={false} axisLine={false} />
                            <YAxis stroke="#94a3b8" fontSize={12} tickLine={false} axisLine={false} />
                            <RechartsTooltip 
                              cursor={{ fill: 'transparent' }}
                              contentStyle={{ backgroundColor: '#1e293b', border: 'none', borderRadius: '8px', color: '#fff' }}
                            />
                            <Bar dataKey="appointment_count" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    {/* Recent Appointments */}
                    <div className="bg-white dark:bg-slate-800 p-6 rounded-xl shadow-sm border border-slate-100 dark:border-slate-700 overflow-hidden">
                      <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-6">Recent Appointments</h3>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead>
                            <tr className="text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-700">
                              <th className="pb-3 font-medium">Patient</th>
                              <th className="pb-3 font-medium">Doctor</th>
                              <th className="pb-3 font-medium">Status</th>
                              <th className="pb-3 font-medium">Time</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-700 text-slate-700 dark:text-slate-300">
                            {recentAppointments.map((appt) => (
                              <tr key={appt.id}>
                                <td className="py-3">{appt.patient_name}</td>
                                <td className="py-3">{appt.doctor_name}</td>
                                <td className="py-3">
                                  <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                                    appt.status === 'confirmed' ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' :
                                    appt.status === 'cancelled' ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400' :
                                    'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400'
                                  }`}>
                                    {appt.status}
                                  </span>
                                </td>
                                <td className="py-3">{new Date(appt.start_time).toLocaleString()}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </>
          } />
          <Route path="/appointments" element={
            <div className="bg-white dark:bg-slate-800 p-8 rounded-xl shadow-sm border border-slate-100 dark:border-slate-700">
              <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-4">All Appointments</h2>
              <p className="text-slate-500 dark:text-slate-400">
                This page will display a comprehensive list of all past and upcoming appointments, along with filtering and scheduling tools.
              </p>
            </div>
          } />
          <Route path="/doctors" element={
            <div className="bg-white dark:bg-slate-800 p-8 rounded-xl shadow-sm border border-slate-100 dark:border-slate-700">
              <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-4">Doctor Management</h2>
              <p className="text-slate-500 dark:text-slate-400">
                This page will allow you to manage doctor profiles, set their available slots, and view detailed workload metrics.
              </p>
            </div>
          } />
        </Routes>
      </div>
    </div>
  );
}
