import { Dashboard } from "./Dashboard.tsx";
import { Landing } from "./Landing.tsx";
import { usePath } from "./router.tsx";

export function App() {
  const path = usePath();
  return path === "/app" || path.startsWith("/app/") ? <Dashboard path={path} /> : <Landing />;
}

export function Wordmark({ href = "/" }: { href?: string }) {
  return (
    <a className="wordmark" href={href}>
      <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="13" /><path d="M9 16.5l4.5 4.5L23 11.5" /></svg>
      Hindsight
    </a>
  );
}
