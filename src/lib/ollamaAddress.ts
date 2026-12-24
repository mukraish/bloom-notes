// The Ollama address as typed ("192.168.1.20" is enough) and as Bloom calls
// it. The same rule as the backend's (nearby.rs), so what you see is used.

export const OLLAMA_PORT = 11434;
export const THIS_MAC = `http://localhost:${OLLAMA_PORT}`;

export function ollamaAddress(typed: string): string {
  const t = typed.trim().replace(/\/+$/, "");
  if (!t || t.includes("://")) return t;
  const m = /^(.*):(\d{1,5})$/.exec(t);
  if (m && (!m[1].includes(":") || m[1].endsWith("]"))) return `http://${t}`;
  if (/^[0-9a-f:]+$/i.test(t) && t.includes(":")) return `http://[${t}]:${OLLAMA_PORT}`;
  return `http://${t}:${OLLAMA_PORT}`;
}

/** Whether the address is this Mac's own Ollama. */
export function onThisMac(url: string): boolean {
  try {
    const h = new URL(ollamaAddress(url)).hostname.toLowerCase();
    return h === "localhost" || h === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(h);
  } catch {
    return false;
  }
}
