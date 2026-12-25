"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

function LoginForm() {
  const params = useSearchParams();
  const next = params.get("next");
  const error = params.get("error");
  const returnPath =
    next?.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";

  return (
    <main className="site-login">
      <section className="site-login-card" aria-labelledby="login-title">
        <div className="site-login-mark" aria-hidden="true">
          ف
        </div>
        <p className="site-login-eyebrow">Protected workspace</p>
        <h1 id="login-title">Invoicing</h1>
        <p className="site-login-copy">
          Enter the workspace password to continue.
        </p>

        <form action="/api/site-auth/login" method="post">
          <input type="hidden" name="next" value={returnPath} />
          <label htmlFor="site-password">Password</label>
          <input
            autoFocus
            autoComplete="current-password"
            id="site-password"
            name="password"
            placeholder="Enter password"
            required
            type="password"
          />
          {error ? (
            <p className="site-login-error" role="alert">
              That password is not correct. Please try again.
            </p>
          ) : null}
          <button type="submit">Open workspace</button>
        </form>
      </section>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="site-login" />}>
      <LoginForm />
    </Suspense>
  );
}
