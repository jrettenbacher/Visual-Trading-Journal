/**
 * Minimaler Client für Azure Blob Storage mit Managed Identity.
 *
 * Bewusst ohne Azure SDK: der Worker braucht nur Hochladen, Auflisten und
 * Herunterladen einzelner Dateien. Anmeldung über den Identitätsendpunkt von
 * Container Apps (IDENTITY_ENDPOINT/IDENTITY_HEADER) mit der Client-ID der
 * benutzerzugewiesenen Identität; der Storage Account erlaubt keinen
 * Zugriff per Schlüssel.
 */

const STORAGE_RESOURCE = "https://storage.azure.com/";
const STORAGE_API_VERSION = "2023-11-03";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface TokenSource {
  token(): Promise<string>;
}

/** Token über den Identitätsendpunkt von Azure Container Apps. */
export class ManagedIdentityToken implements TokenSource {
  private cached: { value: string; expiresAt: number } | undefined;

  constructor(
    private readonly opts: {
      endpoint: string;
      header: string;
      clientId?: string;
      fetch?: FetchLike;
    },
  ) {}

  static fromEnv(env: NodeJS.ProcessEnv = process.env): ManagedIdentityToken {
    const endpoint = env.IDENTITY_ENDPOINT;
    const header = env.IDENTITY_HEADER;
    if (!endpoint || !header) {
      throw new Error("IDENTITY_ENDPOINT/IDENTITY_HEADER fehlen (nur in Azure Container Apps)");
    }
    return new ManagedIdentityToken({ endpoint, header, clientId: env.AZURE_CLIENT_ID });
  }

  async token(): Promise<string> {
    if (this.cached && this.cached.expiresAt - 300_000 > Date.now()) return this.cached.value;
    const url = new URL(this.opts.endpoint);
    url.searchParams.set("resource", STORAGE_RESOURCE);
    url.searchParams.set("api-version", "2019-08-01");
    if (this.opts.clientId) url.searchParams.set("client_id", this.opts.clientId);
    const res = await (this.opts.fetch ?? fetch)(url.toString(), {
      headers: { "X-IDENTITY-HEADER": this.opts.header },
    });
    if (!res.ok) throw new Error(`Managed Identity: HTTP ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_on: string | number };
    this.cached = { value: body.access_token, expiresAt: Number(body.expires_on) * 1000 };
    return body.access_token;
  }
}

export interface BlobItem {
  name: string;
  size: number;
  lastModified: Date;
}

/** Was Sicherung und Wiederherstellungstest vom Speicher brauchen. */
export interface BlobStore {
  upload(name: string, body: Uint8Array, contentType: string): Promise<void>;
  download(name: string): Promise<Uint8Array>;
  list(prefix: string): Promise<BlobItem[]>;
}

export class BlobContainer implements BlobStore {
  private readonly base: string;

  constructor(
    account: string,
    container: string,
    private readonly tokens: TokenSource,
    private readonly fetchFn: FetchLike = fetch,
  ) {
    this.base = `https://${account}.blob.core.windows.net/${container}`;
  }

  private async headers(extra: Record<string, string> = {}): Promise<Record<string, string>> {
    return {
      Authorization: `Bearer ${await this.tokens.token()}`,
      "x-ms-version": STORAGE_API_VERSION,
      "x-ms-date": new Date().toUTCString(),
      ...extra,
    };
  }

  private url(name: string): string {
    return `${this.base}/${name.split("/").map(encodeURIComponent).join("/")}`;
  }

  /** Lädt eine Datei in einem Stück hoch (bis 5.000 MiB je Anfrage). */
  async upload(name: string, body: Uint8Array, contentType: string): Promise<void> {
    const res = await this.fetchFn(this.url(name), {
      method: "PUT",
      headers: await this.headers({
        "x-ms-blob-type": "BlockBlob",
        "Content-Type": contentType,
      }),
      body,
    });
    if (res.status !== 201) {
      throw new Error(`Upload ${name}: HTTP ${res.status} ${await safeText(res)}`);
    }
  }

  async download(name: string): Promise<Uint8Array> {
    const res = await this.fetchFn(this.url(name), { headers: await this.headers() });
    if (!res.ok) throw new Error(`Download ${name}: HTTP ${res.status} ${await safeText(res)}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  /** Listet alle Dateien mit dem Präfix, über alle Seiten. */
  async list(prefix: string): Promise<BlobItem[]> {
    const items: BlobItem[] = [];
    let marker = "";
    do {
      const q = new URLSearchParams({ restype: "container", comp: "list", prefix });
      if (marker) q.set("marker", marker);
      const res = await this.fetchFn(`${this.base}?${q}`, { headers: await this.headers() });
      if (!res.ok) throw new Error(`Liste ${prefix}: HTTP ${res.status} ${await safeText(res)}`);
      const xml = await res.text();
      items.push(...parseBlobList(xml));
      marker = /<NextMarker>([^<]*)<\/NextMarker>/.exec(xml)?.[1] ?? "";
    } while (marker);
    return items;
  }
}

/** Liest Name, Größe und Änderungsdatum aus der XML-Antwort von List Blobs. */
export function parseBlobList(xml: string): BlobItem[] {
  const out: BlobItem[] = [];
  for (const m of xml.matchAll(/<Blob>([\s\S]*?)<\/Blob>/g)) {
    const part = m[1] ?? "";
    const name = /<Name>([^<]*)<\/Name>/.exec(part)?.[1];
    if (!name) continue;
    const size = Number(/<Content-Length>(\d+)<\/Content-Length>/.exec(part)?.[1] ?? 0);
    const modified = /<Last-Modified>([^<]*)<\/Last-Modified>/.exec(part)?.[1];
    out.push({
      name: decodeXml(name),
      size,
      lastModified: modified ? new Date(modified) : new Date(0),
    });
  }
  return out;
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 300);
  } catch {
    return "";
  }
}
