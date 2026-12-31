import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  MyPhoneWidgets,
  myPhoneWidgetsPath,
  phoneWidgetsPath,
  PhoneWidget,
  type PutWidgetOnPhoneBody,
} from "@polen/shared";
import { request } from "../../../lib/api.ts";
import { companyPath } from "../../company/api.ts";

const phoneWidgetsKey = ["phone-widgets"] as const;
const firstReadMs = 8_000;

function readsSoon(mine: MyPhoneWidgets | undefined): boolean {
  if (!mine || mine.phones?.length === 0) return false;
  return mine.widgets.some((widget) => widget.state === "active" && widget.readAt === null);
}

export function usePhoneWidgets(enabled: boolean) {
  return useQuery({
    queryKey: phoneWidgetsKey,
    queryFn: async () => MyPhoneWidgets.parse(await request<unknown>(`${companyPath}${myPhoneWidgetsPath}`)),
    enabled,
    retry: false,
    staleTime: 30_000,
    refetchInterval: (query) => (readsSoon(query.state.data) ? firstReadMs : false),
  });
}

export function usePutOnPhone() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: PutWidgetOnPhoneBody) =>
      PhoneWidget.parse(await request<unknown>(phoneWidgetsPath, { method: "POST", body: JSON.stringify(body) })),
    onSettled: () => client.invalidateQueries({ queryKey: phoneWidgetsKey }),
  });
}

export function useTakeOffPhone() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      request<void>(`${companyPath}${myPhoneWidgetsPath}/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSettled: () => client.invalidateQueries({ queryKey: phoneWidgetsKey }),
  });
}
