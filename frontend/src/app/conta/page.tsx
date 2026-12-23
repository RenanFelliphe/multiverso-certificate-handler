// "Minha conta" moved to Configurações › Conta: old links still work.

import { redirect } from "next/navigation";

export default function AccountPage() {
  redirect("/configuracoes");
}
