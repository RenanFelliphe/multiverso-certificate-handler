"use client";

// The tools moved to /ferramentas; "/" forwards there with the same query
// (?secao, ?repetir, ?origem), so old links keep working.

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";

export default function Home() {
  return (
    <Suspense fallback={null}>
      <Forward />
    </Suspense>
  );
}

function Forward() {
  const router = useRouter();
  const params = useSearchParams();
  useEffect(() => {
    const query = params.toString();
    router.replace(query ? `/ferramentas?${query}` : "/ferramentas");
  }, [params, router]);
  return null;
}
