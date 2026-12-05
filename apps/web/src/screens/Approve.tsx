import { ShieldCheck } from "lucide-react";
import { api, lari, reasonKa, type ApprovalRow } from "../api";
import { ApprovalContent } from "../components/ApprovalContent";
import { EmptyState } from "../components/EmptyState";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";

/**
 * The approval as a bottom sheet over any screen. Passkey is simulated in the UI (see ApprovalContent),
 * then the bank answers for real. Esc or the close button leaves the request pending; the nav badge keeps it visible.
 */
export function ApproveSheet({ open, onClose, approval, onChanged }: {
  open: boolean; onClose: () => void; approval: ApprovalRow | null; onChanged: () => void;
}) {
  const toast = useToast();

  async function approve(a: ApprovalRow): Promise<boolean> {
    try {
      const r = await api.answer(a.id, true);
      if (r.status === "approved") {
        toast.show(`დადასტურდა: ${lari(a.amount_tetri)} დაიბლოკა მხოლოდ ამ კალათისთვის. შემდეგ შეკვეთაზე ლიმიტი ისევ ${a.per_order_max_tetri ? lari(a.per_order_max_tetri) : "იგივეა"}.`, "ok");
        onChanged();
        onClose();
        return true;
      }
      toast.show(`ვერ დადასტურდა: ${r.reasons.map(reasonKa).join(", ")}`, "no");
      onChanged();
      return false;
    } catch (e) {
      toast.show(`ვერ დადასტურდა: ${(e as Error).message}`, "no");
      return false;
    }
  }

  async function decline(a: ApprovalRow) {
    try {
      await api.answer(a.id, false);
      toast.show("უარი ითქვა. თანხა არ დაბლოკილა, მაღაზიას არაფერი გადაეხადა.", "ok");
    } catch (e) {
      toast.show(`ვერ მოხერხდა უარის თქმა: ${(e as Error).message}`, "no");
    }
    onChanged();
    onClose();
  }

  return (
    <Sheet open={open} onClose={onClose} title="შესყიდვის დადასტურება">
      {approval ? (
        <ApprovalContent
          key={approval.id}
          approval={approval}
          onApprove={() => approve(approval)}
          onDecline={() => decline(approval)}
        />
      ) : (
        <EmptyState icon={<ShieldCheck aria-hidden="true" />}>
          დასადასტურებელი არაფერია. როცა აგენტი ლიმიტს გასცდება, აქ გამოჩნდება.
        </EmptyState>
      )}
    </Sheet>
  );
}
