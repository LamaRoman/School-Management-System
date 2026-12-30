"use client";
import useSWR from "swr";
import { useAuth } from "@/hooks/useAuth";
import type { Entitlements } from "@/features/subscriptions/subscriptionTypes";
import { api } from "@/lib/api";

export function useSchoolSubscription(enabled = true) {
  const { user, loading } = useAuth();
  const staffVerified = user?.role !== "TEACHER" && user?.role !== "ACCOUNTANT" || user.emailVerified === true;
  // The identity-specific SWR key avoids exposing stale entitlements after a school switch.
  const key = enabled && !loading && user?.schoolId && user.role !== "SUPER_ADMIN" && staffVerified
    ? ["/school/subscription", user.schoolId, user.id] : null;
  const result = useSWR<Entitlements>(key, () => api.get<Entitlements>("/school/subscription"), {
    refreshInterval: 60_000, revalidateOnFocus: true, keepPreviousData: false,
  });
  return result;
}
