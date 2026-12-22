"use client";

// Template editor (docs/navegacao.md §3: desktop only).

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { TemplateEditor } from "@/components/template-editor/Editor";
import { Alert, LoadingBlock } from "@/components/ui";
import { RequireAuth } from "@/lib/auth";
import { getTemplate, type TemplateDetail } from "@/lib/templates";

export default function TemplateEditorPage() {
  return (
    <RequireAuth>
      <EditorLoader />
    </RequireAuth>
  );
}

function EditorLoader() {
  const { id } = useParams<{ id: string }>();
  const [template, setTemplate] = useState<TemplateDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getTemplate(id).then(
      (t) => alive && setTemplate(t),
      (err: Error) => alive && setError(err.message)
    );
    return () => {
      alive = false;
    };
  }, [id]);

  return (
    <>
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-8 text-center lg:hidden">
        <p className="font-semibold text-ink-800">O editor de templates precisa de uma tela maior.</p>
        <p className="text-sm text-ink-500">Use um computador (tela de pelo menos 1024 px de largura).</p>
        <Link href="/templates" className="text-sm font-semibold text-brand-700 hover:underline">
          ← Voltar aos templates
        </Link>
      </div>
      <div className="hidden lg:block">
        {error ? (
          <div className="mx-auto max-w-xl p-10">
            <Alert kind="error">{error}</Alert>
            <Link href="/templates" className="mt-4 inline-block text-sm font-semibold text-brand-700 hover:underline">
              ← Voltar aos templates
            </Link>
          </div>
        ) : template ? (
          <TemplateEditor key={template.id} template={template} />
        ) : (
          <LoadingBlock />
        )}
      </div>
    </>
  );
}
