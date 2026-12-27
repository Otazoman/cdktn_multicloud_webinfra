import { ComputeAddress } from "@cdktn/provider-google/lib/compute-address";
import { ComputeBackendService } from "@cdktn/provider-google/lib/compute-backend-service";
import { ComputeForwardingRule } from "@cdktn/provider-google/lib/compute-forwarding-rule";
import { ComputeGlobalAddress } from "@cdktn/provider-google/lib/compute-global-address";
import { ComputeGlobalForwardingRule } from "@cdktn/provider-google/lib/compute-global-forwarding-rule";
import { ComputeHealthCheck } from "@cdktn/provider-google/lib/compute-health-check";
import { ComputeNetwork as GoogleVpc } from "@cdktn/provider-google/lib/compute-network";
import { ComputeRegionBackendService } from "@cdktn/provider-google/lib/compute-region-backend-service";
import { ComputeRegionHealthCheck } from "@cdktn/provider-google/lib/compute-region-health-check";
import { ComputeRegionNetworkEndpointGroup } from "@cdktn/provider-google/lib/compute-region-network-endpoint-group";
import { ComputeRegionSslPolicy } from "@cdktn/provider-google/lib/compute-region-ssl-policy";
import { ComputeRegionTargetHttpProxy } from "@cdktn/provider-google/lib/compute-region-target-http-proxy";
import { ComputeRegionTargetHttpsProxy } from "@cdktn/provider-google/lib/compute-region-target-https-proxy";
import {
  ComputeRegionUrlMap,
  ComputeRegionUrlMapPathMatcher,
} from "@cdktn/provider-google/lib/compute-region-url-map";
import { ComputeTargetHttpProxy } from "@cdktn/provider-google/lib/compute-target-http-proxy";
import { ComputeSslPolicy } from "@cdktn/provider-google/lib/compute-ssl-policy";
import { ComputeTargetHttpsProxy } from "@cdktn/provider-google/lib/compute-target-https-proxy";
import { ComputeUrlMap } from "@cdktn/provider-google/lib/compute-url-map";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { Construct } from "constructs";
import { resourceName } from "../../utils/naming";

/* -------------------- Interfaces -------------------- */

export interface GcpBackendConfig {
  /**
   * Construct ID key (Terraform address). Defaults to `name`. To rename
   * the resource without replacing it in state, set this to the old value.
   */
  key?: string;
  name: string;
  /** Default: <project>-google-serverless-neg-<name> / -health-check-<name> */
  names?: { serverlessNeg?: string; healthCheck?: string };
  protocol: string;
  loadBalancingScheme: string;
  timeoutSec?: number;
  cloudRunServiceName?: string;
  healthCheck?: {
    requestPath: string;
    port: number;
  };
}

export interface GcpPathRule {
  paths: string[];
  backendName: string;
}

export interface GcpHostRule {
  hosts: string[];
  pathMatcher: string;
}

export interface GcpPathMatcher {
  name: string;
  defaultBackendName: string;
  pathRules: GcpPathRule[];
}

export interface GcpLbConfig {
  /**
   * Construct ID key (Terraform address). Defaults to `name`. To rename
   * the resource without replacing it in state, set this to the old value.
   */
  key?: string;
  name: string;
  /**
   * Default: <project>-google-lb-ip-<name> / -<http|https>-proxy-<name> /
   * -lb-forwarding-rule-<name>
   */
  names?: { staticIp?: string; proxy?: string; forwardingRule?: string; sslPolicy?: string };
  project: string;
  loadBalancerType: "GLOBAL" | "REGIONAL";
  region?: string;
  backends: GcpBackendConfig[];
  defaultBackendName: string;
  hostRules?: GcpHostRule[];
  pathMatchers?: GcpPathMatcher[];
  /**
   * Header every request must carry (FEAT-09 §2). REGIONAL only. Without it,
   * the URL map answers 403 itself, except the exemptPaths (GET requests the
   * API answers without the header). Cannot be combined with hostRules or
   * pathMatchers. Unset: no check.
   */
  requiredHeader?: { name: string; value: string; exemptPaths: string[] };
  /**
   * Cloud Armor policy of the regional backend services (FEAT-11 §4; REGIONAL
   * only). Unset: none. With a policy, the backend services also write request
   * logs: the matches of the policy are read there.
   */
  securityPolicy?: string;
  reserveStaticIp: boolean;
  protocol: "HTTP" | "HTTPS";
  port: number;
  sslCertificateNames?: string[];
  /**
   * Certificate Manager certificate IDs (REGIONAL only). When set, they are
   * used instead of sslCertificateNames (the two cannot be mixed on a proxy)
   */
  certificateManagerCertificates?: string[];
  networkTier?: string;
  loadBalancingScheme?: string;
  cloudRunResources?: Record<string, any>;
}

/* -------------------- Factory -------------------- */

export function createGoogleLbResources(
  scope: Construct,
  provider: GoogleProvider,
  config: GcpLbConfig,
  vpc: GoogleVpc,
  proxySubnet?: any,
) {
  if (config.loadBalancerType === "GLOBAL") {
    if (config.requiredHeader) {
      throw new Error(
        `Google LB "${config.name}": verifyOrigin is supported on REGIONAL load balancers only ` +
          `(src/config/shared/google/cloudloadbalancing.ts); a GLOBAL load balancer cannot require the header.`,
      );
    }
    return createGlobalLb(scope, provider, config);
  }

  return createRegionalLb(scope, provider, config, vpc, proxySubnet);
}

/* =====================================================
   GLOBAL LB
===================================================== */

function createGlobalLb(
  scope: Construct,
  provider: GoogleProvider,
  config: GcpLbConfig,
) {
  /* ---------- Static IP ---------- */

  const staticIp = config.reserveStaticIp
    ? new ComputeGlobalAddress(scope, `ip-${config.key ?? config.name}`, {
        provider,
        name: resourceName(
          config.names?.staticIp,
          "google",
          "lb-ip",
          config.name,
        ),
      })
    : undefined;

  /* ---------- Backend ---------- */

  const backendServices: Record<string, ComputeBackendService> = {};

  config.backends.forEach((be) => {
    let healthCheckIds: string[] = [];
    let backendData: any[] = [];

    // Support for Cloud Run (Serverless NEG) in Global LB
    if (be.cloudRunServiceName) {
      // Serverless NEG itself is a regional resource even for Global LB
      const sneg = new ComputeRegionNetworkEndpointGroup(
        scope,
        `sneg-${be.key ?? be.name}`,
        {
          provider,
          name: resourceName(
            be.names?.serverlessNeg,
            "google",
            "serverless-neg",
            be.name,
          ),
          region: config.region ?? "asia-northeast1", // Serverless NEG requires a specific region (Default to us-central1 or adjust as needed)
          networkEndpointType: "SERVERLESS",
          cloudRun: {
            service: be.cloudRunServiceName,
          },
        },
      );
      backendData = [
        {
          group: sneg.id,
        },
      ];
    } else {
      // Standard backend with Health Check (Only created if not Cloud Run)
      const hc = new ComputeHealthCheck(scope, `hc-${be.key ?? be.name}`, {
        provider,
        name: resourceName(
          be.names?.healthCheck,
          "google",
          "health-check",
          be.name,
        ),
        httpHealthCheck: {
          port: be.healthCheck?.port ?? 80,
          requestPath: be.healthCheck?.requestPath ?? "/",
        },
      });
      healthCheckIds = [hc.id];
    }

    const backendServiceArgs: any = {
      provider,
      name: be.name,
      protocol: be.protocol,
      loadBalancingScheme: be.loadBalancingScheme,
      backend: backendData,
      timeoutSec: be.timeoutSec ?? 30,
    };

    // Pass health checks only if the backend is not Cloud Run
    if (!be.cloudRunServiceName && healthCheckIds.length > 0) {
      backendServiceArgs.healthChecks = healthCheckIds;
    }

    backendServices[be.name] = new ComputeBackendService(
      scope,
      `be-${be.key ?? be.name}`,
      backendServiceArgs,
    );
  });

  /* ---------- UrlMap ---------- */

  const urlMap = new ComputeUrlMap(scope, `urlmap-${config.key ?? config.name}`, {
    provider,
    name: config.name,
    defaultService: backendServices[config.defaultBackendName].id,
    hostRule: config.hostRules?.map((h) => ({
      hosts: h.hosts,
      pathMatcher: h.pathMatcher,
    })),
    pathMatcher: config.pathMatchers?.map((pm) => ({
      name: pm.name,
      defaultService: backendServices[pm.defaultBackendName].id,
      pathRule: pm.pathRules.map((r) => ({
        paths: r.paths,
        service: backendServices[r.backendName].id,
      })),
    })),
  });

  /* ---------- Proxy + Forwarding ---------- */

  let forwardingRule;

  if (config.protocol === "HTTPS") {
    // TLS 1.2 minimum (MODERN profile), attached to the global HTTPS proxy
    const sslPolicy = new ComputeSslPolicy(scope, `ssl-policy-${config.key ?? config.name}`, {
      provider,
      name: resourceName(config.names?.sslPolicy, "google", "ssl-policy", config.name),
      profile: "MODERN",
      minTlsVersion: "TLS_1_2",
    });

    const proxy = new ComputeTargetHttpsProxy(scope, `proxy-${config.key ?? config.name}`, {
      provider,
      name: resourceName(
        config.names?.proxy,
        "google",
        "https-proxy",
        config.name,
      ),
      urlMap: urlMap.id,
      sslCertificates: config.sslCertificateNames || [],
      sslPolicy: sslPolicy.id,
    });

    forwardingRule = new ComputeGlobalForwardingRule(
      scope,
      `fw-${config.key ?? config.name}`,
      {
        provider,
        name: lbForwardingRuleName(config),
        target: proxy.id,
        portRange: config.port.toString(),
        ipAddress: staticIp?.address,
        loadBalancingScheme: config.loadBalancingScheme,
      },
    );
  } else {
    const proxy = new ComputeTargetHttpProxy(scope, `proxy-${config.key ?? config.name}`, {
      provider,
      name: resourceName(
        config.names?.proxy,
        "google",
        "http-proxy",
        config.name,
      ),
      urlMap: urlMap.id,
    });

    forwardingRule = new ComputeGlobalForwardingRule(
      scope,
      `fw-${config.key ?? config.name}`,
      {
        provider,
        name: lbForwardingRuleName(config),
        target: proxy.id,
        portRange: config.port.toString(),
        ipAddress: staticIp?.address,
        loadBalancingScheme: config.loadBalancingScheme,
      },
    );
  }

  return {
    forwardingRule,
    backendServices,
    urlMap,
    staticIp,
  };
}

/* =====================================================
   REGIONAL LB
===================================================== */

function createRegionalLb(
  scope: Construct,
  provider: GoogleProvider,
  config: GcpLbConfig,
  vpc: GoogleVpc,
  proxySubnet?: any,
) {
  if (!config.region) {
    throw new Error("Regional LB requires region");
  }
  if (config.requiredHeader && (config.hostRules || config.pathMatchers)) {
    throw new Error(
      `Google LB "${config.name}": verifyOrigin builds its own hostRule and pathMatcher, so the ` +
        `hostRules and pathMatchers of its configuration cannot be set (src/config/shared/google/cloudloadbalancing.ts).`,
    );
  }

  /* ---------- Static IP ---------- */

  const staticIp = config.reserveStaticIp
    ? new ComputeAddress(scope, `ip-${config.key ?? config.name}`, {
        provider,
        name: resourceName(
          config.names?.staticIp,
          "google",
          "lb-ip",
          config.name,
        ),
        region: config.region,
      })
    : undefined;

  /* ---------- Backend ---------- */

  const backendServices: Record<string, ComputeRegionBackendService> = {};

  config.backends.forEach((be) => {
    let healthCheckIds: string[] = [];
    let backendData: any[] = [];

    // Check if cloudRunServiceName is defined (replaces isCloudRun flag)
    if (be.cloudRunServiceName) {
      const sneg = new ComputeRegionNetworkEndpointGroup(
        scope,
        `sneg-${be.key ?? be.name}`,
        {
          provider,
          name: resourceName(
            be.names?.serverlessNeg,
            "google",
            "serverless-neg",
            be.name,
          ),
          region: config.region!,
          networkEndpointType: "SERVERLESS",
          cloudRun: {
            service: be.cloudRunServiceName,
          },
        },
      );
      backendData = [
        {
          group: sneg.id,
          capacityScaler: 1.0,
        },
      ];
    } else {
      // Standard backend with Health Check
      const hc = new ComputeRegionHealthCheck(scope, `hc-${be.key ?? be.name}`, {
        provider,
        name: resourceName(
          be.names?.healthCheck,
          "google",
          "health-check",
          be.name,
        ),
        region: config.region!,
        httpHealthCheck: {
          port: be.healthCheck?.port,
          requestPath: be.healthCheck?.requestPath,
        },
      });
      healthCheckIds = [hc.id];
    }

    const backendServiceArgs: any = {
      provider,
      name: be.name,
      protocol: be.protocol,
      loadBalancingScheme: be.loadBalancingScheme,
      backend: backendData,
      region: config.region!,
      timeoutSec: be.timeoutSec ?? 30,
      securityPolicy: config.securityPolicy,
      logConfig: config.securityPolicy ? { enable: true, sampleRate: 1 } : undefined,
    };

    // healthCheckIds is only set for non-Cloud Run backends, as Cloud Run backends use NEG which doesn't require explicit health checks in the backend service configuration
    if (!be.cloudRunServiceName && healthCheckIds.length > 0) {
      backendServiceArgs.healthChecks = healthCheckIds;
    }

    backendServices[be.name] = new ComputeRegionBackendService(
      scope,
      `be-${be.key ?? be.name}`,
      backendServiceArgs,
    );
  });

  /* ---------- UrlMap ---------- */

  const defaultService = backendServices[config.defaultBackendName].id;
  const requiredHeader = config.requiredHeader;
  const urlMap = new ComputeRegionUrlMap(scope, `urlmap-${config.key ?? config.name}`, {
    provider,
    name: config.name,
    region: config.region,
    defaultService,
    ...(requiredHeader
      ? {
          hostRule: [{ hosts: ["*"], pathMatcher: ORIGIN_VERIFY_PATH_MATCHER }],
          pathMatcher: [originVerifyPathMatcher(defaultService, requiredHeader)],
        }
      : {}),
  });

  /* ---------- Proxy + Forwarding ---------- */

  let forwardingRule;
  // The proxy-only subnet is used only for ordering (it is not attribute-linked
  // to the forwarding rule). It must not be set as `subnetwork`: proxy-only
  // subnets cannot host a forwarding rule IP.
  const fwDependsOn = proxySubnet ? [proxySubnet] : [];

  if (config.protocol === "HTTPS") {
    // TLS 1.2 minimum (MODERN profile), attached to the regional HTTPS proxy
    const sslPolicy = new ComputeRegionSslPolicy(scope, `ssl-policy-${config.key ?? config.name}`, {
      provider,
      name: resourceName(config.names?.sslPolicy, "google", "region-ssl-policy", config.name),
      region: config.region,
      profile: "MODERN",
      minTlsVersion: "TLS_1_2",
    });

    const proxy = new ComputeRegionTargetHttpsProxy(
      scope,
      `proxy-${config.key ?? config.name}`,
      {
        provider,
        name: resourceName(
          config.names?.proxy,
          "google",
          "https-proxy",
          config.name,
        ),
        urlMap: urlMap.id,
        ...(config.certificateManagerCertificates?.length
          ? { certificateManagerCertificates: config.certificateManagerCertificates }
          : { sslCertificates: config.sslCertificateNames || [] }),
        region: config.region,
        sslPolicy: sslPolicy.id,
      },
    );

    forwardingRule = new ComputeForwardingRule(scope, `fw-${config.key ?? config.name}`, {
      provider,
      name: lbForwardingRuleName(config),
      target: proxy.id,
      portRange: config.port.toString(),
      ipAddress: staticIp?.address,
      region: config.region,
      networkTier: config.networkTier,
      loadBalancingScheme: config.loadBalancingScheme,
      network: vpc.id,
      dependsOn: fwDependsOn,
    });
  } else {
    const proxy = new ComputeRegionTargetHttpProxy(
      scope,
      `proxy-${config.key ?? config.name}`,
      {
        provider,
        name: resourceName(
          config.names?.proxy,
          "google",
          "http-proxy",
          config.name,
        ),
        urlMap: urlMap.id,
        region: config.region,
      },
    );

    forwardingRule = new ComputeForwardingRule(scope, `fw-${config.key ?? config.name}`, {
      provider,
      name: lbForwardingRuleName(config),
      target: proxy.id,
      portRange: config.port.toString(),
      ipAddress: staticIp?.address,
      region: config.region,
      networkTier: config.networkTier,
      loadBalancingScheme: config.loadBalancingScheme,
      network: vpc.id,
      dependsOn: fwDependsOn,
    });
  }

  return {
    forwardingRule,
    backendServices,
    urlMap,
    staticIp,
  };
}

/** Name of the path matcher that checks the header (used by the host rule "*") */
const ORIGIN_VERIFY_PATH_MATCHER = "origin-verify";

/**
 * The path matcher of a REGIONAL URL map that answers 403 without the header
 * (FEAT-09 §2, §6). Route rules are evaluated by priority:
 * 1. the header matches: the API;
 * 2. one of the exempt paths (fullPathMatch, query string ignored): the API;
 * 3. everything else: fault injection aborts with 403 (routeAction, 100 %).
 */
function originVerifyPathMatcher(
  defaultService: string,
  requiredHeader: NonNullable<GcpLbConfig["requiredHeader"]>,
): ComputeRegionUrlMapPathMatcher {
  return {
    name: ORIGIN_VERIFY_PATH_MATCHER,
    defaultService,
    routeRules: [
      {
        priority: 1,
        service: defaultService,
        matchRules: [
          {
            prefixMatch: "/",
            headerMatches: [
              { headerName: requiredHeader.name, exactMatch: requiredHeader.value },
            ],
          },
        ],
      },
      {
        priority: 2,
        service: defaultService,
        matchRules: requiredHeader.exemptPaths.map((path) => ({ fullPathMatch: path })),
      },
      {
        priority: 3,
        matchRules: [{ prefixMatch: "/" }],
        routeAction: {
          weightedBackendServices: [{ backendService: defaultService, weight: 100 }],
          faultInjectionPolicy: { abort: { httpStatus: 403, percentage: 100 } },
        },
      },
    ],
  };
}

function lbForwardingRuleName(config: GcpLbConfig): string {
  return resourceName(
    config.names?.forwardingRule,
    "google",
    "lb-forwarding-rule",
    config.name,
  );
}
