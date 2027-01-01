export async function studioApi<T>(path: string, method = "GET", data?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method, cache: "no-store", signal,
    ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  })
  let body: { error?: string }
  try { body = await response.json() }
  catch { throw new Error(`Service unavailable (HTTP ${response.status}). Check the RKHS backend.`) }
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`)
  return body as T
}
