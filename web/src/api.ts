/** Calls to the local skelton server. Errors carry the server's French message. */
import type {
  NodeDetail, NodeInfo, ProjectEntry, ProjectMap, ProjectSummary,
} from "../../src/shared/api-types.ts";

/** An answer of the server other than success; `status` 404 means "not there". */
export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => null)) as { erreur?: string } | null;
  if (!res.ok) throw new ApiError(body?.erreur ?? `Le serveur skelton a répondu ${res.status}.`, res.status);
  if (body === null) throw new Error("Réponse illisible du serveur skelton : relance « skelton ui ».");
  return body as T;
}

const q = encodeURIComponent;

export const fetchProjects = () => request<ProjectEntry[]>("api/projets");
export const addProject = (chemin: string) =>
  request<ProjectEntry>("api/projets", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chemin }),
  });
export const forgetProject = (id: string) => request<{ retire: boolean }>(`api/projets?projet=${q(id)}`, { method: "DELETE" });

/** Server-Sent Events: the server says when the project's files were analysed again. */
export const liveUpdatesUrl = (projet: string) => `api/evenements?projet=${q(projet)}`;
export const fetchSummary = (projet: string) => request<ProjectSummary>(`api/projet?projet=${q(projet)}`);
export const fetchMap = (projet: string) => request<ProjectMap>(`api/carte?projet=${q(projet)}`);
export const fetchDetail = (projet: string, id: number, signal?: AbortSignal) =>
  request<NodeDetail>(`api/element?projet=${q(projet)}&id=${id}`, signal ? { signal } : {});
export const findElement = (projet: string, chemin: string, nom: string | null) =>
  request<NodeInfo>(`api/trouver?projet=${q(projet)}&chemin=${q(chemin)}${nom ? `&nom=${q(nom)}` : ""}`);
export const searchElements = (projet: string, text: string, signal?: AbortSignal) =>
  request<NodeInfo[]>(`api/chercher?projet=${q(projet)}&q=${q(text)}&limite=40`, signal ? { signal } : {});
