import ResourceErrorState from "@/features/dashboard/ResourceErrorState";
import { usePollingResource } from "@/features/dashboard/usePollingResource";
import { Card, CardContent } from "@/shared/ui/card";
import { Skeleton } from "@/shared/ui/skeleton";
import type { Session } from "@supabase/supabase-js";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import CalendarView from "./CalendarView";
import {
  createAppointment,
  getCalendar,
  rescheduleAppointment,
  updateAppointmentStatus,
} from "./appointments.api";
import type { CreateAppointmentInput } from "./appointments.types";

interface CalendarPageProps {
  session: Session;
  onUpdated: (date: Date) => void;
  timeZone: string;
}

export default function CalendarPage({
  session,
  onUpdated,
  timeZone,
}: CalendarPageProps) {
  const { t } = useTranslation();
  const load = useCallback(
    (bypassCache: boolean) => getCalendar(session.access_token, bypassCache),
    [session.access_token],
  );
  const resource = usePollingResource(load, onUpdated);
  const refresh = () => resource.reload(false, true);
  const withStatus = async <T,>(action: () => Promise<T>) => {
    const result = await action();
    await refresh();
    return result;
  };
  if (resource.loading && !resource.data)
    return <Skeleton className="h-170 rounded-xl" />;
  if (resource.error && !resource.data)
    return (
      <ResourceErrorState
        title={t("calendar.unavailable")}
        description={t("calendar.unavailableDescription")}
        onRetry={() => void resource.reload(true, true)}
      />
    );
  return (
    <>
      {resource.error ? (
        <Card role="alert" className="mb-4 border-amber-200 bg-amber-50/50">
          <CardContent className="text-sm text-amber-900">
            {t("calendar.refreshFailed")}
          </CardContent>
        </Card>
      ) : null}
      <CalendarView
        appointments={resource.data?.appointments ?? []}
        doctors={resource.data?.doctors ?? []}
        timeZone={timeZone}
        onCreate={(input: CreateAppointmentInput) =>
          withStatus(() => createAppointment(session.access_token, input))
        }
        onReschedule={(id, input) =>
          withStatus(() =>
            rescheduleAppointment(session.access_token, id, input),
          )
        }
        onStatusChange={(id, status) =>
          withStatus(() =>
            updateAppointmentStatus(session.access_token, id, status),
          ).then(() => undefined)
        }
      />
    </>
  );
}
