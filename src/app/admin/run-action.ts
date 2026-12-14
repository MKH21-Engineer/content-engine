import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { describeIntakeError } from "@/lib/intake/errors";
import { idSchema } from "@/lib/validation";

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "");

/**
 * Runs one article action, then sends the editor back to the article page with a notice (what went wrong, in plain
 * words) or a confirmation. If `work` returns a string it is used as the confirmation. Redirects happen outside the
 * try block so they aren't swallowed.
 */
export async function runAction(
  fd: FormData,
  work: (articleId: string, version: string) => Promise<unknown>,
  opts: { anchor?: string; done?: string } = {},
): Promise<never> {
  const id = idSchema.safeParse(text(fd, "articleId"));
  if (!id.success) redirect("/admin/articles");
  let query = "";
  try {
    const result = await work(id.data, text(fd, "v"));
    const done = typeof result === "string" ? result : opts.done;
    if (done) query = `?done=${encodeURIComponent(done)}`;
  } catch (err) {
    const known = describeIntakeError(err);
    if (!known) console.error("[action]", err);
    query = `?notice=${encodeURIComponent(known?.message ?? "Something went wrong. Try again.")}`;
  }
  revalidatePath(`/admin/articles/${id.data}`);
  redirect(`/admin/articles/${id.data}${query}${opts.anchor ?? ""}`);
}
