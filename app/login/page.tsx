type LoginPageProps = {
  searchParams: Promise<{ error?: string; next?: string }>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const returnPath =
    params.next?.startsWith("/") && !params.next.startsWith("//")
      ? params.next
      : "/dashboard";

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
          {params.error ? (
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
