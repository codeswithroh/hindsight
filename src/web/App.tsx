import { Dashboard } from "./Dashboard.tsx";
import { Landing } from "./Landing.tsx";
import { usePath } from "./router.tsx";

export function App() {
  const path = usePath();
  return path === "/app" || path.startsWith("/app/") ? <Dashboard path={path} /> : <Landing />;
}

