"use client";

// Actions on one certificate, as allowed for the user
// (docs/cursos-alunos-dashboards/design.md §10): download (signed),
// second copy and cancel (pending: everyone; signed: owner only; in a
// batch awaiting signature: none — the batch is canceled instead).

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui";
import { useMe } from "@/lib/auth";
import {
  cancelCertificate,
  downloadCertificate,
  reissueCertificate,
  type CertificateStatus,
} from "@/lib/certificates";

export interface ActionableCertificate {
  id: string;
  status: CertificateStatus;
  studentName: string;
  courseName: string;
  verificationCode: string;
}

export function CertificateActions({
  certificate,
  onChanged,
  compact = false,
}: {
  certificate: ActionableCertificate;
  /** After cancel/reissue (receives the new certificate id on reissue). */
  onChanged: (newId?: string) => void;
  compact?: boolean;
}) {
  const me = useMe();
  const router = useRouter();
  const [open, setOpen] = useState<"cancel" | "reissue" | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { status } = certificate;
  const canChange = status === "pending" || (status === "signed" && me.role === "owner");
  const signed = status === "signed";

  const download = async () => {
    setDownloading(true);
    setError(null);
    try {
      await downloadCertificate(certificate.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setDownloading(false);
    }
  };

  const describe = (
    <p>
      <strong>{certificate.studentName}</strong> · {certificate.courseName} · <code>{certificate.verificationCode}</code>
    </p>
  );

  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1">
      {signed && (
        <Button variant="ghost" onClick={() => void download()} loading={downloading}>
          {compact ? "⬇" : "⬇ Baixar"}
        </Button>
      )}
      {canChange && (
        <>
          <Button variant="ghost" onClick={() => setOpen("reissue")}>
            Segunda via
          </Button>
          <Button variant="ghost" onClick={() => setOpen("cancel")}>
            Cancelar
          </Button>
        </>
      )}
      {error && <span className="text-xs text-red-700">{error}</span>}

      {open === "cancel" && (
        <ConfirmDialog
          title="Cancelar certificado"
          confirmLabel="Cancelar certificado"
          reason
          typeToConfirm={signed ? certificate.studentName : undefined}
          onClose={() => setOpen(null)}
          onConfirm={async (reason) => {
            await cancelCertificate(certificate.id, reason);
            setOpen(null);
            onChanged();
          }}
        >
          {describe}
          <p>
            O certificado deixa de valer e libera o aluno para uma nova emissão nesta edição.
            {signed && " Ele já está assinado: o PDF não poderá mais ser baixado."} Não dá para desfazer.
          </p>
        </ConfirmDialog>
      )}
      {open === "reissue" && (
        <ConfirmDialog
          title="Emitir segunda via"
          confirmLabel="Cancelar e emitir a segunda via"
          reason
          typeToConfirm={signed ? certificate.studentName : undefined}
          onClose={() => setOpen(null)}
          onConfirm={async (reason) => {
            const created = await reissueCertificate(certificate.id, reason);
            setOpen(null);
            onChanged(created.id);
            router.push(`/certificados/${created.id}`);
          }}
        >
          {describe}
          <p>
            Este certificado é cancelado e um novo, <strong>pendente</strong>, é criado na mesma edição com os mesmos dados
            (data, carga e linha da planilha). Corrija o que for preciso no aluno ou no novo certificado e inclua-o num lote
            para assinar. O novo recebe outro código de verificação.
          </p>
        </ConfirmDialog>
      )}
    </span>
  );
}
