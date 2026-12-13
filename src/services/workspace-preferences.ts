import { safeStorage } from "../lib/safe-storage.ts";
import { getAdapter } from "../adapter/registry.ts";

const PREFIX = "opencharts:workspace:";

export function workspaceKey(name: string): string {
  return `${PREFIX}${name}`;
}

export function readWorkspace<T>(name: string, fallback: T): T {
  const raw = safeStorage.getItem(workspaceKey(name));
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeWorkspace(name: string, value: unknown): void {
  const raw = JSON.stringify(value);
  safeStorage.setItem(workspaceKey(name), raw);
  try {
    void getAdapter().storage?.set(workspaceKey(name), raw);
  } catch {
    // Adapter registration can lag the first render. Local state remains valid.
  }
}

export async function readWorkspaceRemote<T>(name: string): Promise<T | null> {
  try {
    const raw = await getAdapter().storage?.get(workspaceKey(name));
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
