/** Calls to the local skelton server. Errors carry the server's French message. */
import type { NodeDetail, NodeInfo, ProjectMap, ProjectSummary } from "../../src/shared/api-types.ts";

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, signal ? { signal } : {});
  const body = (await res.json().catch(() => null)) as { erreur?: string } | null;
  if (!res.ok) throw new Error(body?.erreur ?? `Le serveur skelton a répondu ${res.status}.`);
  if (body === null) throw new Error("Réponse illisible du serveur skelton : relance « skelton ui ».");
  return body as T;
}

export const fetchSummary = () => getJson<ProjectSummary>("api/projet");
export const fetchMap = () => getJson<ProjectMap>("api/carte");
export const fetchDetail = (id: number, signal?: AbortSignal) => getJson<NodeDetail>(`api/element?id=${id}`, signal);
export const searchElements = (q: string, signal?: AbortSignal) =>
  getJson<NodeInfo[]>(`api/chercher?q=${encodeURIComponent(q)}&limite=40`, signal);
