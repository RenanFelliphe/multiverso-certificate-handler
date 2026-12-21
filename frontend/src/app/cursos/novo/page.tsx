"use client";

import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { CourseForm } from "@/components/CourseForm";
import { RequireAuth } from "@/lib/auth";

export default function NewCoursePage() {
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader crumbs={[{ href: "/cursos", label: "Cursos" }]} title="Novo curso" />
        <PageBody>
          <CourseForm />
        </PageBody>
      </AppShell>
    </RequireAuth>
  );
}
