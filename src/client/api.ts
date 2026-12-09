import { z } from "zod";

export async function api<S extends z.ZodType>(path: string, schema: S, options?: RequestInit): Promise<z.output<S>> {
  let response: Response;
  try { response = await fetch(path, { ...options, credentials: "same-origin", cache: "no-store" }); }
  catch { options?.signal?.throwIfAborted(); throw new Error("Cannot reach the local report service. Check that it is running and retry."); }
  let data: unknown;
  try { data = await response.json(); } catch { throw new Error("The local service returned an unreadable response. Retry the request."); }
  if (!response.ok) {
    const failure = z.object({ error: z.string() }).safeParse(data);
    throw new Error(failure.success ? failure.data.error : `The request failed (${response.status}).`);
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new Error("The local service returned an unexpected response. Reload the page and retry.");
  return parsed.data;
}
export const post = (body: unknown, signal?: AbortSignal): RequestInit => ({
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
});
export const message = (error: unknown) => error instanceof Error ? error.message : "The request failed. Please retry.";
