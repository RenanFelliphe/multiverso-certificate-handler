"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { CourseForm } from "@/components/CourseForm";
import { Alert, LoadingBlock } from "@/components/ui";
import { RequireAuth } from "@/lib/auth";
import { getCourse, type Course } from "@/lib/catalog";

export default function EditCoursePage() {
  return (
    <RequireAuth>
      <AppShell>
        <EditCourse />
      </AppShell>
    </RequireAuth>
  );
}

function EditCourse() {
  const { id } = useParams<{ id: string }>();
  const [course, setCourse] = useState<Course | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getCourse(id).then(setCourse, (err: Error) => setError(err.message));
  }, [id]);

  return (
    <>
      <PageHeader
        crumbs={[
          { href: "/cursos", label: "Cursos" },
          ...(course ? [{ href: `/cursos/${course.id}`, label: course.name }] : []),
        ]}
        title="Editar curso"
      />
      <PageBody>
        {error ? <Alert kind="error">{error}</Alert> : course ? <CourseForm course={course} /> : <LoadingBlock />}
      </PageBody>
    </>
  );
}
