"use server";
import { dashboardSession } from "../dashboard-data";
import { creditAccess, identityNotice } from "./credit-access";
import { assertBetaMode } from "@/lib/platform-mode";
import { revalidatePath } from "next/cache";

export async function deposit(formData: FormData) {
  try {
    assertBetaMode();
  } catch {
    return { error: "Adição de créditos de teste indisponível." };
  }
  const amount = Number(formData.get("amount"));
  if (!Number.isSafeInteger(amount) || amount < 50 || amount > 10000)
    return { error: "Escolha entre 50 e 10 000 créditos inteiros de teste." };
  const access = await creditAccess();
  if (!access.available) return { error: access.error };
  if (amount > access.maximum)
    return { error: "O saldo mudou. Confirme o limite disponível na carteira." };
  const { supabase, user } = await dashboardSession();
  const { data, error } = await supabase.rpc("process_deposit", {
    p_user_id: user.id,
    p_amount: amount,
  });
  if (error?.message?.startsWith("IDENTITY_REQUIRED:"))
    return { error: identityNotice };
  if (error?.code === "42501")
    return { error: "Não foi possível autorizar a operação. Consulte a sua participação responsável." };
  if (error || data?.success !== true || !Number.isFinite(data.new_balance))
    return {
      error:
        "Não foi possível confirmar a operação. Consulte o histórico antes de repetir.",
    };
  revalidatePath("/dashboard", "layout");
  return { success: true, new_balance: data?.new_balance };
}

export async function requestWithdrawal() {
  return {
    error:
      "Levantamentos indisponíveis no beta. Os créditos são fictícios e não têm valor monetário.",
  };
}
