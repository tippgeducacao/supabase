// Regras puras da edge crm-gerenciar-emails-dominios (Gerenciar CRM › E-mails, 21/12/2026).
// Sem rede: o resolvedor de DNS e a lista do Resend chegam de fora, para os testes (vitest).

import type { DominioResend } from "../_shared/emailProviders/resend.ts";

/** Nome de domínio aceito para consultar (minúsculo, sem porta nem caminho). */
const DOMINIO = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** Teto de consultas por chamada: a tela manda uns 10 domínios; acima disso é engano ou abuso. */
export const MAX_DOMINIOS = 30;

export function dominiosValidos(entrada: unknown): string[] {
  if (!Array.isArray(entrada)) return [];
  const limpos = entrada
    .filter((d): d is string => typeof d === "string")
    .map((d) => d.trim().toLowerCase())
    .filter((d) => DOMINIO.test(d));
  return [...new Set(limpos)].slice(0, MAX_DOMINIOS);
}

/** Segundos níveis do registro.br: em `x.com.br` o domínio-pai tem três partes (igual a `emails.ts` da tela). */
const SEGUNDO_NIVEL_BR = new Set(["com", "org", "net", "edu", "gov", "art", "blog", "eco", "emp", "ind", "inf", "med", "nom", "tec", "vet"]);

export function dominioRaiz(dominio: string): string {
  const p = dominio.toLowerCase().split(".").filter(Boolean);
  if (p.length <= 2) return p.join(".");
  const n = p[p.length - 1] === "br" && SEGUNDO_NIVEL_BR.has(p[p.length - 2]) ? 3 : 2;
  return p.slice(-n).join(".");
}

/** O que consultar na lista negra: os pedidos e os do Resend, cada um com o domínio-pai. */
export function paraConferir(pedidos: string[], doResend: string[]): string[] {
  const todos = [...pedidos, ...doResend];
  return dominiosValidos([...todos, ...todos.map(dominioRaiz)]);
}

export interface DominioConta {
  nome: string;
  status: string;
  regiao: string | null;
  criado_em: string | null;
  envio: string | null;
}

/** O que a tela precisa de cada domínio do Resend (sem id nem registros de DNS). */
export function resumirDominiosResend(lista: DominioResend[]): DominioConta[] {
  return lista
    .map((d) => ({
      nome: d.name.trim().toLowerCase(),
      status: d.status,
      regiao: typeof d.region === "string" ? d.region : null,
      criado_em: typeof d.created_at === "string" ? d.created_at : null,
      envio: typeof d.capabilities?.sending === "string" ? d.capabilities.sending : null,
    }))
    .sort((a, b) => a.nome.localeCompare(b.nome));
}

export interface ListaNegra {
  /** false = não deu para confiar na resposta (a Spamhaus recusou a consulta, ou o DNS falhou). */
  conferido: boolean;
  motivo?: string;
  /** domínio → código da listagem (ex.: "127.0.1.2") ou null quando está limpo. */
  dominios: Record<string, string | null>;
}

/** Resolve um nome em registros A. Deve LANÇAR um erro de nome "NotFound" quando o nome não existe. */
export type ResolverA = (nome: string) => Promise<string[]>;

const LISTADO = /^127\.0\.1\.\d{1,3}$/;
/** 127.255.255.x = a Spamhaus recusou a consulta (resolvedor público, excesso, consulta errada). */
const RECUSA = /^127\.255\.255\.\d{1,3}$/;
/** Domínio de teste da própria Spamhaus: tem de responder 127.0.1.2, senão a consulta não vale. */
export const DOMINIO_TESTE = "dbltest.com";

async function consultar(resolver: ResolverA, dominio: string): Promise<string[]> {
  try {
    return await resolver(`${dominio}.dbl.spamhaus.org`);
  } catch (e) {
    if ((e as { name?: string })?.name === "NotFound") return []; // nome inexistente = fora da lista
    throw e;
  }
}

/**
 * Confere os domínios na DBL da Spamhaus (a lista negra que pegou o ppgeducacao.com em 16/12/2026).
 * Primeiro pergunta pelo domínio de teste: sem a resposta certa, nada é afirmado ("não conferido"),
 * porque a Spamhaus responde "limpo" ou um código de recusa a quem consulta por DNS público.
 */
export async function conferirListaNegra(dominios: string[], resolver: ResolverA): Promise<ListaNegra> {
  const vazio = (motivo: string): ListaNegra => ({ conferido: false, motivo, dominios: {} });
  try {
    const teste = await consultar(resolver, DOMINIO_TESTE);
    if (!teste.includes("127.0.1.2")) {
      return vazio(
        teste.some((r) => RECUSA.test(r))
          ? "A Spamhaus recusou a consulta feita pelo servidor do sistema."
          : "O DNS do servidor não respondeu o teste da Spamhaus.",
      );
    }
    const respostas = await Promise.all(dominios.map(async (d) => [d, await consultar(resolver, d)] as const));
    if (respostas.some(([, r]) => r.some((x) => RECUSA.test(x)))) {
      return vazio("A Spamhaus recusou parte das consultas.");
    }
    const resultado: Record<string, string | null> = {};
    for (const [d, r] of respostas) resultado[d] = r.find((x) => LISTADO.test(x)) ?? null;
    return { conferido: true, dominios: resultado };
  } catch {
    return vazio("O DNS do servidor não respondeu.");
  }
}
