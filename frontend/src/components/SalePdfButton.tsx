import { useMutation } from "@tanstack/react-query";
import { FileDown } from "lucide-react";
import { download } from "../lib/api";
import type { Sale } from "../lib/types";
import { Button } from "./ui";

/** Baixa a nota de venda em A4, gerada no servidor. */
export default function SalePdfButton({ sale, variant = "secondary" }: { sale: Sale; variant?: "primary" | "secondary" }) {
  const pdf = useMutation({ mutationFn: () => download(`/sales/${sale.id}/pdf`, `venda-${sale.number}.pdf`) });
  return (
    <Button variant={variant} loading={pdf.isPending} onClick={() => pdf.mutate()}>
      {!pdf.isPending && <FileDown className="h-4 w-4" />}
      {pdf.isError ? "Falhou, tentar de novo" : "Baixar PDF A4"}
    </Button>
  );
}
