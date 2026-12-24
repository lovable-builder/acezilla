"use server";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireWriter } from "@/lib/workspace";

const list = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean).slice(0, 30);

export async function saveCategory(formData: FormData): Promise<void> {
  const { workspace } = await requireWriter();
  const id = String(formData.get("id") ?? "");
  await createAdminClient().from("categories").update({ keywords: list(String(formData.get("keywords") ?? "")), wiki_articles: list(String(formData.get("wiki") ?? "")).map((t) => t.replaceAll(" ", "_")) }).eq("id", id).eq("workspace_id", workspace.id);
  revalidatePath("/", "layout");
}

export async function mapProduct(formData: FormData): Promise<void> {
  const { workspace } = await requireWriter();
  const source = String(formData.get("source") ?? "");
  if (!["allegro", "woocommerce"].includes(source)) return;
  await createAdminClient().from("product_category").upsert({ workspace_id: workspace.id, source, external_id: String(formData.get("external_id") ?? ""), category_id: String(formData.get("category_id") ?? "") }, { onConflict: "workspace_id,source,external_id" });
  revalidatePath("/", "layout");
}
