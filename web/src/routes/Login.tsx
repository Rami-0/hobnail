import { Card, CardContent } from "../ui/Card.tsx";
import { Field, TextInput } from "../ui/Field.tsx";
import { PageHeader } from "../ui/PageHeader.tsx";
import { LogInIcon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import type { InviteValidation } from "../api/gen/InviteValidation.ts";
import { api, refreshSession, useSession } from "../api/session.ts";
import { safeNext, useRoute } from "../app/router.ts";
import { Button } from "../ui/Button.tsx";

export default function Login({ token }: { token?: string }) {
  const { session } = useSession();
  const loc = useRoute();
  const next = safeNext(loc.search.get("next"));
  if (session?.database === false) {
    return <main className="login"><p role="alert">Database unavailable. Check the Hobnail instance, then reload this page.</p></main>;
  }
  if (session?.onboarding_locked) {
    return <main className="login"><p>Run <code>hobnail set-password</code> on the host to create the owner account, then reload this page.</p></main>;
  }
  const mode = token !== undefined ? "invite" : session?.owner_exists === false ? "onboarding" : "login";
  return <Credentials key={mode + (token ?? "")} mode={mode} token={token} next={next} />;
}

function Credentials({ mode, token, next }: {
  mode: "login" | "onboarding" | "invite";
  token: string | undefined;
  next: string;
}) {
  const usernameInput = useRef<HTMLInputElement>(null);
  useEffect(() => { usernameInput.current?.focus(); }, []);
  const creating = mode !== "login";
  const title = mode === "invite" ? "Accept invitation" : creating ? "Create owner account" : "Sign in to Hobnail";
  const path = mode === "invite" ? "/api/v1/invites/accept" : creating ? "/api/v1/onboarding/owner" : "/api/login";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mismatch, setMismatch] = useState(false);
  const [wait, setWait] = useState(0);
  const [invite, setInvite] = useState<InviteValidation>();

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    void api.get<InviteValidation>(`/api/v1/invites/validate?token=${encodeURIComponent(token)}`, { signal: controller.signal }).then((r) => {
      if (!controller.signal.aborted && r.kind === "ok") setInvite(r.data);
    });
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setWait(wait - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || wait > 0 || invite?.valid === false) return;
    const form = new FormData(event.currentTarget);
    const username = String(form.get("username"));
    const password = String(form.get("password"));
    if (creating && password !== form.get("confirm")) {
      setMismatch(true);
      event.currentTarget.querySelector<HTMLInputElement>('[name="confirm"]')?.focus();
      return;
    }
    setMismatch(false);
    setBusy(true);
    setError("");
    const r = await api.post(path, { username, password, token, setup_code: mode === "onboarding" ? String(form.get("setup_code")) : undefined });
    if (r.kind === "ok") {
      window.location.replace(mode === "onboarding" ? "/app/setup" : mode === "invite" ? "/app" : next);
      return;
    }
    setBusy(false);
    if (r.kind === "rate_limited") {
      setWait(r.retryAfter);
      return;
    }
    if (r.kind === "stale" && mode === "onboarding") {
      await refreshSession();
      return;
    }
    setError(r.kind === "sign_in" ? "Incorrect username or password." : r.message);
  }

  const message = wait > 0 ? `Too many attempts. Try again in ${wait} s.` :
    invite?.valid === false ? "This invitation is invalid or expired." : error;

  return (
    <main id="main" className="page auth">
      <img className="auth-mark" src="/icon.svg" alt="" width="68" height="68" />
      <Card className="login">
        <PageHeader title={title} description={
          mode === "onboarding" ? <span data-testid="no-password">Enter the setup code from the container log (docker logs hobnail) or service journal (journalctl -u hobnail), then create the owner account.</span> :
          invite?.valid ? `You were invited as ${invite.role}.` : undefined
        } />
        <CardContent>
        <form data-testid={mode} method="post" action={path} onSubmit={(event) => void submit(event)}>
          {mode === "onboarding" && <Field id="setup-code" label="Setup code">
            <TextInput type="password" name="setup_code" autoComplete="off" required maxLength={128} spellCheck={false} />
          </Field>}
          <Field id="username" label="Username">
            <TextInput name="username" ref={usernameInput} autoComplete="username" required maxLength={64} />
          </Field>
          <Field id="pw" label="Password" hint={creating ? "Use at least 8 characters." : undefined}>
            <TextInput
              type="password" name="password"
              autoComplete={creating ? "new-password" : "current-password"}
              required minLength={creating ? 8 : undefined} maxLength={1024}
              aria-describedby={message ? "login-msg" : undefined}
            />
          </Field>
          {creating && <Field id="confirm" label="Confirm password" error={mismatch ? "The passwords do not match." : undefined}>
            <TextInput type="password" name="confirm" onChange={() => setMismatch(false)} autoComplete="new-password" required maxLength={1024} />
          </Field>}
          {message && <p className="form-msg" id="login-msg" role="alert" data-testid="login-error">{message}</p>}
          <div className="login-acts">
            <Button type="submit" variant="default" size="lg" leadingIcon={<LogInIcon aria-hidden="true" />} busy={busy} disabled={wait > 0 || invite?.valid === false}>
              {creating ? title : "Sign in"}
            </Button>
            {mode === "invite" && <a className="btn btn-link" data-testid="signin" href="/app/login">Sign in</a>}
          </div>
        </form>
        </CardContent>
      </Card>
    </main>
  );
}
