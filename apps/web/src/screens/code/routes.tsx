import { Navigate, useParams, type RouteObject } from "react-router";

function SessionRedirect() {
  const { sessionId = "" } = useParams();
  return <Navigate to={`/c/${encodeURIComponent(sessionId)}`} replace />;
}

export const codeRoutes: RouteObject[] = [
  { path: "code", element: <Navigate to="/" replace /> },
  { path: "code/:sessionId", element: <SessionRedirect /> },
];
