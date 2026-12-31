import { Navigate, Outlet } from "react-router";
import { useCompanyMe } from "./queries.ts";

export function AdminOnly() {
  const me = useCompanyMe();
  if (me.data !== undefined && me.data?.person.role !== "admin") return <Navigate to="/settings/company" replace />;
  return <Outlet />;
}
