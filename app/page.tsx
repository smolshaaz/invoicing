"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function Home() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/dashboard");
  }, [router]);

  return (
    <main className="standalone-state">
      <section>
        <span className="standalone-mark">ف</span>
        <h1>Invoicing</h1>
        <p>Opening workspace…</p>
        <Link className="button primary" href="/dashboard">
          Open dashboard
        </Link>
      </section>
    </main>
  );
}
