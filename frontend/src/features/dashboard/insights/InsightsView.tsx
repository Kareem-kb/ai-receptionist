import { getFormattingLocale } from "@/i18n";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";
import { Progress } from "@/shared/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";
import { Skeleton } from "@/shared/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui/table";
import { ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { InfoTooltip } from "./InfoTooltip";
import type { DashboardInsights, InsightChannel } from "./insights.types";

interface InsightsPageProps {
  insights: DashboardInsights | null;
  loading: boolean;
  refreshError?: boolean;
  days: number;
  channel: InsightChannel;
  onDaysChange: (days: number) => void;
  onChannelChange: (channel: InsightChannel) => void;
}

export default function InsightsPage({
  insights,
  loading,
  refreshError = false,
  days,
  channel,
  onDaysChange,
  onChannelChange,
}: InsightsPageProps) {
  const { t, i18n } = useTranslation();
  const locale = getFormattingLocale(i18n.language);
  const finiteNumber = (value: unknown) => {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  };
  const formatNumber = (value: unknown) =>
    new Intl.NumberFormat(locale).format(finiteNumber(value));
  const formatPercent = (value: unknown) =>
    new Intl.NumberFormat(locale, {
      style: "percent",
      maximumFractionDigits: 1,
    }).format(finiteNumber(value) / 100);
  const formatMoney = (microusd: unknown) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 2,
    }).format(finiteNumber(microusd) / 1_000_000);
  const formatTechnicalLabel = (
    group: "intentLabels" | "toolLabels",
    value: string,
  ) => {
    const fallback = value
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
    return t(`insights.${group}.${value}`, { defaultValue: fallback });
  };
  const formatTechnicalDescription = (
    group: "intentDescriptions" | "toolDescriptions",
    value: string,
  ) =>
    t(`insights.${group}.${value}`, {
      defaultValue: t("insights.tooltips.unknownCategory"),
    });
  const explainedLabel = (
    label: string,
    content: string,
    className?: string,
  ) => (
    <InfoTooltip
      label={label}
      content={content}
      accessibleLabel={t("common.moreInformation", { label })}
      className={className}
    />
  );

  if (loading && !insights) {
    return (
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} className="h-40 rounded-xl" />
        ))}
      </div>
    );
  }
  if (!insights) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("insights.unavailable")}</CardTitle>
          <CardDescription>
            {t("insights.unavailableDescription")}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const cards: Array<{
    label: string;
    explanation: string;
    value: string;
    valueDirection?: "ltr" | "rtl";
  }> = [
    {
      label: t("insights.conversations"),
      explanation: t("insights.tooltips.conversations"),
      value: formatNumber(insights.ai.conversations),
    },
    {
      label: t("insights.resolutionRate"),
      explanation: t("insights.tooltips.resolutionRate"),
      value: formatPercent(insights.ai.resolved_rate),
    },
    {
      label: t("insights.aiBookings"),
      explanation: t("insights.tooltips.aiBookings"),
      value: t("insights.aiBookingsValue", {
        ai: formatNumber(insights.funnel.booked_conversations),
        total: formatNumber(insights.appointments.total),
      }),
      valueDirection: "ltr",
    },
    {
      label: t("insights.billableCost"),
      explanation: t("insights.tooltips.billableCost"),
      value: formatMoney(insights.ai.billable_cost_microusd),
    },
  ];
  const performanceMetrics = [
    {
      label: t("insights.resolutionRate"),
      explanation: t("insights.tooltips.resolutionRate"),
      value: insights.ai.resolved_rate,
    },
    {
      label: t("insights.actionSuccess"),
      explanation: t("insights.tooltips.actionSuccess"),
      value: insights.ai.action_success_rate,
    },
    {
      label: t("insights.bookingConversion"),
      explanation: t("insights.tooltips.bookingConversion"),
      value: insights.funnel.booking_conversion_rate,
    },
    {
      label: t("insights.repeatPatients"),
      explanation: t("insights.tooltips.repeatPatients"),
      value: insights.appointments.repeat_patient_share,
    },
    {
      label: t("insights.reminderDelivery"),
      explanation: t("insights.tooltips.reminderDelivery"),
      value: insights.appointments.reminder_delivery_rate,
    },
  ];
  const trend = insights.daily_activity.map((item) => ({
    ...item,
    label: new Date(`${item.day}T12:00:00`).toLocaleDateString(locale, {
      month: "short",
      day: "numeric",
    }),
  }));
  const warnings = [
    insights.health.stuck_runs > 0
      ? t("insights.healthStuckRuns", { count: insights.health.stuck_runs })
      : null,
    insights.health.failed_messages_24h > 0
      ? t("insights.healthFailedMessages", {
          count: insights.health.failed_messages_24h,
        })
      : null,
  ].filter(Boolean) as string[];

  return (
    <div className="space-y-6">
      {refreshError ? (
        <Card role="alert" className="border-amber-200 bg-amber-50/50">
          <CardContent className="text-sm text-amber-900">
            {t("insights.refreshFailed")}
          </CardContent>
        </Card>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">{t("insights.filters")}</p>
          <p className="text-xs text-muted-foreground">
            {insights.range.from} – {insights.range.to}
          </p>
        </div>
        <div className="flex gap-2">
          <Select
            value={String(days)}
            onValueChange={(value) => onDaysChange(Number(value))}
          >
            <SelectTrigger
              className="w-32"
              aria-label={t("insights.periodFilter")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7">
                {t("insights.lastDays", { count: 7 })}
              </SelectItem>
              <SelectItem value="30">
                {t("insights.lastDays", { count: 30 })}
              </SelectItem>
              <SelectItem value="90">
                {t("insights.lastDays", { count: 90 })}
              </SelectItem>
              <SelectItem value="180">
                {t("insights.lastDays", { count: 180 })}
              </SelectItem>
              <SelectItem value="366">
                {t("insights.lastDays", { count: 366 })}
              </SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={channel}
            onValueChange={(value) => onChannelChange(value as InsightChannel)}
          >
            <SelectTrigger
              className="w-36"
              aria-label={t("insights.channelFilter")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(
                ["all", "whatsapp", "instagram", "website"] as InsightChannel[]
              ).map((value) => (
                <SelectItem key={value} value={value}>
                  {t(`channels.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {warnings.length ? (
        <Card className="border-amber-300 bg-amber-50/60">
          <CardHeader className="flex-row items-center gap-2">
            <ShieldAlert className="size-5 text-amber-700" />
            <CardTitle className="text-base">
              {t("insights.healthTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm text-amber-900">
            {warnings.map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <Card
            key={card.label}
            className="bg-linear-to-t from-primary/5 to-card shadow-xs"
          >
            <CardHeader>
              <CardDescription>
                {explainedLabel(card.label, card.explanation)}
              </CardDescription>
              <CardTitle
                dir={card.valueDirection}
                className={`text-3xl tabular-nums ${i18n.dir() === "rtl" ? "text-right" : "text-left"}`}
              >
                {card.value}
              </CardTitle>
            </CardHeader>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(320px,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle>{t("insights.chartTitle")}</CardTitle>
            <CardDescription>{t("insights.chartDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="h-85">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trend}>
                <defs>
                  <linearGradient id="messages" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="5%"
                      stopColor="var(--color-primary)"
                      stopOpacity={0.25}
                    />
                    <stop
                      offset="95%"
                      stopColor="var(--color-primary)"
                      stopOpacity={0}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="var(--color-border)" />
                <XAxis dataKey="label" axisLine={false} tickLine={false} />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={false}
                  tickFormatter={formatNumber}
                />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="messages"
                  name={t("insights.messages")}
                  stroke="var(--color-primary)"
                  fill="url(#messages)"
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="bookings"
                  name={t("insights.bookings")}
                  stroke="var(--color-chart-2)"
                  fill="transparent"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t("insights.performance")}</CardTitle>
            <CardDescription>
              {t("insights.performanceDescription")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {performanceMetrics.map((metric) => (
              <div key={metric.label} className="space-y-2">
                <div className="flex justify-between text-sm">
                  {explainedLabel(metric.label, metric.explanation)}
                  <span className="font-medium">
                    {formatPercent(metric.value)}
                  </span>
                </div>
                <Progress value={metric.value} />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("insights.channelPerformance")}</CardTitle>
          <CardDescription>
            {t("insights.channelPerformanceDescription")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("insights.channel")}</TableHead>
                <TableHead>{t("insights.conversations")}</TableHead>
                <TableHead>{t("insights.bookings")}</TableHead>
                <TableHead>
                  {explainedLabel(
                    t("insights.actualCost"),
                    t("insights.tooltips.actualCost"),
                  )}
                </TableHead>
                <TableHead>
                  {explainedLabel(
                    t("insights.billableCost"),
                    t("insights.tooltips.billableCost"),
                  )}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {insights.channel_breakdown.map((item) => (
                <TableRow key={item.channel}>
                  <TableCell>{t(`channels.${item.channel}`)}</TableCell>
                  <TableCell>{formatNumber(item.conversations)}</TableCell>
                  <TableCell>{formatNumber(item.bookings)}</TableCell>
                  <TableCell>
                    {formatMoney(item.actual_cost_microusd)}
                  </TableCell>
                  <TableCell>
                    {formatMoney(item.billable_cost_microusd)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              {explainedLabel(
                t("insights.intentBreakdown"),
                t("insights.tooltips.intentBreakdown"),
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {insights.intent_breakdown.map((item) => {
              const label = formatTechnicalLabel("intentLabels", item.intent);
              return (
                <div
                  key={item.intent}
                  className="flex items-center justify-between gap-3 text-sm"
                >
                  {explainedLabel(
                    label,
                    formatTechnicalDescription(
                      "intentDescriptions",
                      item.intent,
                    ),
                  )}
                  <span className="tabular-nums">
                    {formatNumber(item.runs)}
                  </span>
                </div>
              );
            })}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              {explainedLabel(
                t("insights.toolBreakdown"),
                t("insights.tooltips.toolBreakdown"),
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {insights.tool_breakdown.map((item) => {
              const label = formatTechnicalLabel("toolLabels", item.tool_name);
              return (
                <div
                  key={item.tool_name}
                  className="flex items-center justify-between gap-3 text-sm"
                >
                  {explainedLabel(
                    label,
                    formatTechnicalDescription(
                      "toolDescriptions",
                      item.tool_name,
                    ),
                  )}
                  <span className="tabular-nums">
                    {formatNumber(item.calls)}
                  </span>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
