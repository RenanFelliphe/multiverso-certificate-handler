"use client";

// Confirmation of a critical action (docs/arquitetura/design.md §3): the
// person types the item's name, and gives a reason when the action asks
// for one. The action runs here so its error shows inside the dialog.

import { useState, type ReactNode } from "react";
import { Alert, Button, FormField, Modal, fieldClass } from "@/components/ui";

const key = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  typeToConfirm,
  reason = false,
  onConfirm,
  onClose,
}: {
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  /** When given, the button only unlocks after this text is typed. */
  typeToConfirm?: string;
  /** Ask for a reason (passed to onConfirm). */
  reason?: boolean;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = (!typeToConfirm || key(typed) === key(typeToConfirm)) && (!reason || why.trim().length >= 3);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(why.trim());
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-4 text-sm text-ink-700">
        {children}
        {reason && (
          <FormField label="Motivo" hint="Fica registrado no histórico.">
            <textarea className={`${fieldClass} w-full`} rows={2} maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} />
          </FormField>
        )}
        {typeToConfirm && (
          <FormField label={<>Para confirmar, digite <strong>{typeToConfirm}</strong></>}>
            <input className={`${fieldClass} w-full`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </FormField>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex gap-3">
          <Button onClick={() => void submit()} disabled={!ready} loading={busy}>
            {confirmLabel}
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Voltar
          </Button>
        </div>
      </div>
    </Modal>
  );
}
