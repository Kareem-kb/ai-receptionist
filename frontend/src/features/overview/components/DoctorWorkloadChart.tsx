import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/ui/card';
import { getFormattingLocale } from '@/shared/lib/locale';
import type { DashboardDoctorStat } from '../overview.types';
import { useTranslation } from 'react-i18next';

interface DoctorWorkloadChartProps {
  data: DashboardDoctorStat[];
}

export default function DoctorWorkloadChart({ data }: DoctorWorkloadChartProps) {
  const { t, i18n } = useTranslation();
  const formatNumber = (value: number) => new Intl.NumberFormat(getFormattingLocale(i18n.language)).format(value);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('workload.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="h-[300px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
              <XAxis 
                dataKey="name" 
                stroke="var(--color-muted-foreground)" 
                fontSize={12} 
                tickLine={false} 
                axisLine={false} 
                interval={0}
                angle={-45}
                textAnchor="end"
                height={80}
              />
              <YAxis stroke="var(--color-muted-foreground)" fontSize={12} tickLine={false} axisLine={false} tickFormatter={formatNumber} />
              <RechartsTooltip 
                cursor={{ fill: 'var(--color-accent)' }}
                contentStyle={{ backgroundColor: 'var(--color-card)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius)', color: 'var(--color-foreground)' }}
              />
              <Bar dataKey="appointment_count" fill="var(--color-primary)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}
