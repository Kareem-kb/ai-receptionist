import { getFormattingLocale } from "@/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { useTranslation } from "react-i18next";
import type { TooltipContentProps } from "recharts";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  XAxis,
  YAxis,
} from "recharts";
import type { DashboardDoctorStat } from "./overview.types";

interface DoctorWorkloadChartProps {
  data: DashboardDoctorStat[];
}

type WorkloadPoint = DashboardDoctorStat & { shortName: string };

const doctorFirstName = (name: string) => {
  const withoutTitle = name.replace(/^(?:Dr\.?|د\.?)\s*/i, "").trim();
  return withoutTitle.split(/\s+/)[0] || name;
};

export default function DoctorWorkloadChart({
  data,
}: DoctorWorkloadChartProps) {
  const { t, i18n } = useTranslation();
  const formatNumber = (value: number) =>
    new Intl.NumberFormat(getFormattingLocale(i18n.language)).format(value);
  const chartData: WorkloadPoint[] = data.map((doctor) => ({
    ...doctor,
    shortName: doctorFirstName(doctor.name),
  }));
  const chartWidth = Math.max(560, chartData.length * 68);

  const tooltip = ({ active, payload }: TooltipContentProps) => {
    const doctor = payload?.[0]?.payload as WorkloadPoint | undefined;
    if (!active || !doctor) return null;

    return (
      <div className="min-w-44 rounded-lg border bg-popover px-3 py-2 text-start text-sm shadow-md">
        <p className="font-medium text-popover-foreground">{doctor.name}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {doctor.department}
        </p>
        <p className="mt-2 text-xs text-popover-foreground">
          {t("workload.appointments")}:{" "}
          <span className="font-semibold">
            {formatNumber(doctor.appointment_count)}
          </span>
        </p>
      </div>
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("workload.title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <div
          className="overflow-x-auto pb-2"
          tabIndex={0}
          aria-label={t("workload.scrollLabel")}
        >
          <div className="h-65" style={{ minWidth: chartWidth }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} barCategoryGap="45%">
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="var(--color-border)"
                />
                <XAxis
                  dataKey="shortName"
                  stroke="var(--color-muted-foreground)"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  interval={0}
                  tickMargin={10}
                  height={36}
                />
                <YAxis
                  stroke="var(--color-muted-foreground)"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={formatNumber}
                />
                <RechartsTooltip
                  cursor={{ fill: "var(--color-accent)" }}
                  content={tooltip}
                />
                <Bar
                  dataKey="appointment_count"
                  barSize={22}
                  fill="var(--color-primary)"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
