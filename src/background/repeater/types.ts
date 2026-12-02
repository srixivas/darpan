import type { RepeaterResultDto } from "../../shared/dto";
import type { RepeaterFetchBridge } from "../fetch-dispatcher";
import type { Cdp, CdpTarget } from "../session/cdp";

export type RepeaterSendOptions = {
  followRedirects: boolean;
  scheme?: "http" | "https";
  timeoutMs?: number;
};

export type RepeaterDeps = {
  cdp: Cdp;
  tabId(): number | null;
  tabUrl?: () => string | null | Promise<string | null>;
  sessions?: () => Array<{ target: CdpTarget; type: string }>;
  fetch?: RepeaterFetchBridge;
  now?: () => number;
  makeToken?: () => string;
  maxBodyBytes?: number;
  readTimeoutMs?: number;
  defaultTimeoutMs?: number;
  log?: (msg: string, err: unknown) => void;
};

export interface RepeaterEngine {
  send(raw: string, opts: RepeaterSendOptions): Promise<RepeaterResultDto>;
  onSessionChange(tabId: number | null): void;
}
