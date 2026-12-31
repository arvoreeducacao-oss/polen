import { useQuery } from "@tanstack/react-query";
import { CompanyAccount, CompanyServerMove } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { request } from "../../lib/api.ts";
import { usesSimulatedCompany } from "../company/api.ts";

const accountPath = "/api/company/account";
const json = (body: unknown) => JSON.stringify(body);

export type CompanyAccountApi = {
  account: () => Promise<CompanyAccount>;
  signIn: (server?: string) => Promise<CompanyAccount>;
  cancel: () => Promise<CompanyAccount>;
  moveServer: (server: string) => Promise<CompanyServerMove>;
  unlink: () => Promise<CompanyAccount>;
};

export const httpCompanyAccountApi: CompanyAccountApi = {
  account: async () => CompanyAccount.parse(await request(accountPath)),
  signIn: async (server) =>
    CompanyAccount.parse(
      await request(`${accountPath}/sign-in`, { method: "POST", body: json(server ? { server } : {}) }),
    ),
  cancel: async () => CompanyAccount.parse(await request(`${accountPath}/sign-in`, { method: "DELETE" })),
  moveServer: async (server) =>
    CompanyServerMove.parse(await request(`${accountPath}/server`, { method: "PUT", body: json({ server }) })),
  unlink: async () => CompanyAccount.parse(await request(accountPath, { method: "DELETE" })),
};

function simulatedStatus(): CompanyAccount["status"] | null {
  if (typeof window === "undefined") return null;
  const value = new URLSearchParams(window.location.search).get("account");
  return value === "none" || value === "linking" || value === "failed" || value === "linked" || value === "removed"
    ? value
    : null;
}

export const exampleServerHost = `${brand.slug}.northwind.example.com`;
const exampleServer = `https://${exampleServerHost}`;

let simulated: CompanyAccount = {
  status: "none",
  server: null,
  defaultServer: exampleServer,
  linking: null,
};

function simulatedLinkLifetimeMs(): number {
  if (typeof window === "undefined") return 5 * 60_000;
  return new URLSearchParams(window.location.search).get("expire") === "fast" ? 6_000 : 5 * 60_000;
}

function linking(server: string): CompanyAccount {
  return {
    status: "linking",
    server,
    defaultServer: simulated.defaultServer,
    linking: {
      code: "QK7-4TM",
      url: `${server}/gateway/devices/link`,
      expiresAt: new Date(Date.now() + simulatedLinkLifetimeMs()).toISOString(),
    },
  };
}

export const simulatedCompanyAccountApi: CompanyAccountApi = {
  account: async () => {
    const forced = simulatedStatus();
    if (forced === "linking") return linking(simulated.defaultServer ?? exampleServer);
    if (forced) return { ...simulated, status: forced, linking: null };
    if (simulated.linking && Date.parse(simulated.linking.expiresAt) <= Date.now())
      simulated = { ...simulated, status: "none", linking: null };
    return simulated;
  },
  signIn: async (server) => {
    simulated = linking(server ?? simulated.defaultServer ?? exampleServer);
    return simulated;
  },
  cancel: async () => {
    simulated = { ...simulated, status: "none", linking: null };
    return simulated;
  },
  moveServer: async (server) => {
    simulated = { ...simulated, server: new URL(server).origin };
    return { outcome: "moved", account: simulated };
  },
  unlink: async () => {
    simulated = { ...simulated, status: "none", server: null, linking: null };
    return simulated;
  },
};

export const companyAccountApi: CompanyAccountApi = usesSimulatedCompany
  ? simulatedCompanyAccountApi
  : httpCompanyAccountApi;

export const companyAccountKey = ["company", "account"] as const;

export function useCompanyAccount(enabled: boolean) {
  return useQuery({
    queryKey: companyAccountKey,
    queryFn: companyAccountApi.account,
    enabled,
    retry: false,
    refetchInterval: (query) => (query.state.data?.status === "linking" ? 2000 : false),
  });
}
