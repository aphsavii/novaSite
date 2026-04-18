import { freestyle, VmSpec } from "freestyle-sandboxes";
import { VmDevServer } from "@freestyle-sh/with-dev-server";
import { VmPtySession } from "@freestyle-sh/with-pty";
import { VmWebTerminal } from "@freestyle-sh/with-ttyd";
import {
  VM_PORT,
  WORKDIR,
  DEV_COMMAND_TERMINAL_PORT,
  ADDITIONAL_TERMINALS_PORT,
} from "@/lib/vars";

export type VmRuntimeMetadata = {
  vmId: string;
  previewUrl: string;
  devCommandTerminalUrl: string;
  additionalTerminalsUrl: string;
};

type VmDomainEntry =
  | string
  | {
      domain?: string;
      vmPort?: number;
      port?: number;
    };

type VmCreateResult = {
  vmId: string;
  domains?: VmDomainEntry[];
};

const formatFreestyleError = (error: unknown) => {
  if (!(error instanceof Error)) return String(error);

  const withBody = error as Error & { body?: unknown; cause?: unknown };
  const parts = [error.message];

  if (withBody.body !== undefined) {
    try {
      parts.push(`body=${JSON.stringify(withBody.body)}`);
    } catch {
      parts.push("body=[unserializable]");
    }
  }

  if (withBody.cause !== undefined) {
    try {
      parts.push(`cause=${JSON.stringify(withBody.cause)}`);
    } catch {
      parts.push("cause=[unserializable]");
    }
  }

  return parts.join(" | ");
};

const sleep = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const isTransientVmCreateError = (error: unknown) => {
  const text = formatFreestyleError(error).toLowerCase();
  return (
    text.includes("fetch failed") ||
    text.includes("econnreset") ||
    text.includes("etimedout") ||
    text.includes("socket hang up")
  );
};

const createVmWithRetry = async (
  request: Parameters<typeof freestyle.vms.create>[0],
  maxAttempts = 3,
): Promise<VmCreateResult> => {
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return (await freestyle.vms.create(request)) as VmCreateResult;
    } catch (error) {
      lastError = error;
      if (!isTransientVmCreateError(error) || attempt >= maxAttempts) {
        throw error;
      }

      console.warn("Transient VM creation error, retrying.", {
        attempt,
        maxAttempts,
        error: formatFreestyleError(error),
      });
      await sleep(400 * attempt);
    }
  }

  throw lastError;
};

const devCommandPty = new VmPtySession({
  sessionId: "adorable-dev-command",
});

export const adorableVmSpec = new VmSpec({
  with: {
    devCommandPty,
    devServer: new VmDevServer({
      workdir: WORKDIR,
      devCommandPty,
    }),
    devCommandTerminal: new VmWebTerminal({
      pty: devCommandPty,
      port: DEV_COMMAND_TERMINAL_PORT,
      theme: {
        background: "#09090b",
      },
    }),
    additionalTerminals: new VmWebTerminal({
      cwd: WORKDIR,
      port: ADDITIONAL_TERMINALS_PORT,
    }),
  },
});

export const createVmForRepo = async (
  repoId: string,
): Promise<VmRuntimeMetadata> => {
  const customDomainSuffix = process.env["FREESTYLE_VM_DOMAIN_SUFFIX"]?.trim();
  const suffix = customDomainSuffix || "adorable.style.dev";

  const requestedPreviewDomain = `${crypto.randomUUID()}-${suffix}`;
  const requestedDevTerminalDomain = `dev-command-${requestedPreviewDomain}`;
  const requestedAdditionalTerminalsDomain =
    `terminals-${requestedPreviewDomain}`;

  const createOptionsBase = {
    snapshot: adorableVmSpec,
    recreate: true,
    workdir: WORKDIR,
    persistence: {
      type: "sticky" as const,
    },
    git: {
      repos: [
        {
          path: WORKDIR,
          repo: repoId,
        },
      ],
      config: {
        user: {
          name: "Adorable",
          email: "adorable@freestyle.sh",
        },
      },
    },
  };

  const requestedDomains = [
    {
      domain: requestedPreviewDomain,
      vmPort: VM_PORT,
    },
    {
      domain: requestedDevTerminalDomain,
      vmPort: DEV_COMMAND_TERMINAL_PORT,
    },
    {
      domain: requestedAdditionalTerminalsDomain,
      vmPort: ADDITIONAL_TERMINALS_PORT,
    },
  ];

  const normalizeDomain = (entry: VmDomainEntry): string | null => {
    if (typeof entry === "string") return entry;
    return typeof entry.domain === "string" ? entry.domain : null;
  };

  const resolveUrlForPort = (
    domains: VmDomainEntry[] | undefined,
    port: number,
    fallbackDomain: string,
  ) => {
    const byPort = domains?.find((entry) => {
      if (typeof entry === "string") return false;
      return entry.vmPort === port || entry.port === port;
    });
    const byPortDomain = byPort ? normalizeDomain(byPort) : null;
    const firstDomain = domains?.map(normalizeDomain).find(Boolean) ?? null;
    const resolvedDomain = byPortDomain ?? firstDomain ?? fallbackDomain;
    return `https://${resolvedDomain}`;
  };

  let vmResult: VmCreateResult;
  let usedProviderAssignedDomains = false;
  try {
    vmResult = await createVmWithRetry({
      ...createOptionsBase,
      domains: requestedDomains,
    });
  } catch (error) {
    console.warn(
      "VM creation with custom domains failed, retrying with provider-assigned domains.",
      {
        repoId,
        requestedPreviewDomain,
        error: formatFreestyleError(error),
      },
    );

    usedProviderAssignedDomains = true;
    vmResult = await createVmWithRetry(createOptionsBase);
  }

  if (!usedProviderAssignedDomains) {
    return {
      vmId: vmResult.vmId,
      previewUrl: `https://${requestedPreviewDomain}`,
      devCommandTerminalUrl: `https://${requestedDevTerminalDomain}`,
      additionalTerminalsUrl: `https://${requestedAdditionalTerminalsDomain}`,
    };
  }

  return {
    vmId: vmResult.vmId,
    previewUrl: resolveUrlForPort(
      vmResult.domains,
      VM_PORT,
      requestedPreviewDomain,
    ),
    devCommandTerminalUrl: resolveUrlForPort(
      vmResult.domains,
      DEV_COMMAND_TERMINAL_PORT,
      requestedDevTerminalDomain,
    ),
    additionalTerminalsUrl: resolveUrlForPort(
      vmResult.domains,
      ADDITIONAL_TERMINALS_PORT,
      requestedAdditionalTerminalsDomain,
    ),
  };
};
