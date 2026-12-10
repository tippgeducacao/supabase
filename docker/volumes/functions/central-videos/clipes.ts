// Varre as pastas do Drive (com subpastas) e devolve só os vídeos. A conexão é a da casa (Tráfego Pago).
import { chamarDrive, type Dependencias } from "../trafego-drive-pasta/handler.ts";

const PASTA = "application/vnd.google-apps.folder";
const NIVEIS = 5;
const PASTAS_POR_BUSCA = 20; // o filtro do Drive tem limite de tamanho
const TETO = 1500;

export interface Clipe {
  id: string;
  nome: string;
  duracao_s: number | null;
  tamanho: number | null;
}

interface Item {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  videoMediaMetadata?: { durationMillis?: string };
}

export async function listarClipes(raizes: string[], deps: Dependencias, token: string): Promise<Clipe[]> {
  const clipes = new Map<string, Clipe>();
  const vistas = new Set(raizes);
  let nivel = [...raizes];
  for (let n = 0; n < NIVEIS && nivel.length && clipes.size < TETO; n++) {
    const proximas: string[] = [];
    for (let i = 0; i < nivel.length; i += PASTAS_POR_BUSCA) {
      const pais = nivel.slice(i, i + PASTAS_POR_BUSCA).map((id) => `'${id}' in parents`).join(" or ");
      const q = encodeURIComponent(`(${pais}) and trashed = false and (mimeType = '${PASTA}' or mimeType = 'video/mp4' or mimeType = 'video/quicktime')`);
      const campos = encodeURIComponent("nextPageToken,files(id,name,mimeType,size,videoMediaMetadata(durationMillis))");
      let pagina: string | undefined;
      do {
        const r: { files?: Item[]; nextPageToken?: string } = await chamarDrive(deps, token,
          `/files?q=${q}&fields=${campos}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${pagina ? `&pageToken=${encodeURIComponent(pagina)}` : ""}`);
        for (const it of r.files ?? []) {
          if (it.mimeType === PASTA) {
            if (!vistas.has(it.id)) { vistas.add(it.id); proximas.push(it.id); }
            continue;
          }
          const ms = Number(it.videoMediaMetadata?.durationMillis);
          clipes.set(it.id, {
            id: it.id, nome: it.name,
            duracao_s: ms > 0 ? Math.round(ms / 10) / 100 : null,
            tamanho: it.size ? Number(it.size) : null,
          });
        }
        pagina = r.nextPageToken;
      } while (pagina && clipes.size < TETO);
    }
    nivel = proximas;
  }
  return [...clipes.values()];
}
