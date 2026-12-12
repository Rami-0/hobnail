import { FailureNote, useSettings } from "./shared.tsx";

type Login = { id: number; ts: number; kind: string; subject: string; detail: string };
/** Recent sign-ins. Your password and sessions are on your Account page. */
export default function Security() {
  const { data, failure, load } = useSettings<{ recent_logins: Login[] }>("security");
  return <>
    <section className="settings-section">
      <h2>Recent sign-ins</h2>
      <FailureNote failure={failure} retry={() => { void load(); }} />
      {data?.recent_logins.length === 0 && <p className="muted">No recent sign-ins.</p>}
      <div className="settings-list">{data?.recent_logins.map((login) => <div className="settings-row" key={login.id}>
        <div><strong>{login.subject}</strong><p>{login.kind === "auth.login_failed" ? "Failed sign-in" : "Signed in"}{login.detail.trim() && ` · ${login.detail}`}</p></div>
        <time dateTime={new Date(login.ts * 1000).toISOString()}>{new Date(login.ts * 1000).toLocaleString()}</time>
      </div>)}</div>
    </section>
  </>;
}
