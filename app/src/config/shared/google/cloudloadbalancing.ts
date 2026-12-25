import { LOCATION, PROJECT_NAME, PUBLIC_DOMAIN } from "./common";

export const gcpLbConfigs = [
  /* =====================================================
     1. Regional HTTP Load Balancer
     - Simple HTTP access for Cloud Run
  ===================================================== */
  {
    name: "run-regional-http-lb",
    // Names of the LB's resources (omitted: default name)
    names: {
      staticIp: "run-regional-http-lb-ip",
      proxy: "run-regional-http-lb-http-proxy",
      forwardingRule: "run-regional-http-lb-http-fw",
    },
    build: false,
    // FEAT-09 §2: the URL map answers 403 without the X-Origin-Verify header
    // (ORIGIN_VERIFY_TOKEN, src/config/shared/apicontainer.ts originVerify).
    // The value travels in clear text over HTTP: not for production.
    verifyOrigin: true,
    project: PROJECT_NAME,
    loadBalancerType: "REGIONAL",
    region: LOCATION,
    reserveStaticIp: true,
    protocol: "HTTP",
    port: 80,
    networkTier: "PREMIUM",
    loadBalancingScheme: "EXTERNAL_MANAGED",

    // DNS settings
    dnsConfig: {
      subdomain: PUBLIC_DOMAIN,
      fqdn: `api.${PUBLIC_DOMAIN}`,
    },

    // SSL is not used for HTTP
    managedSsl: undefined,

    backends: [
      {
        name: "run-http-backend",
        // serverlessNeg: Cloud Run backends / healthCheck: other backends
        names: { serverlessNeg: "run-http-backend-sneg" },
        protocol: "HTTP",
        loadBalancingScheme: "EXTERNAL_MANAGED",
        cloudRunServiceName: "web-service-with-lb",
      },
    ],
    defaultBackendName: "run-http-backend",
  },

  /* =====================================================
     2. Regional HTTPS Load Balancer
     - Secure access using SSL certificates
  ===================================================== */
  {
    name: "run-regional-https-lb",
    // Names of the LB's resources (omitted: default name)
    names: {
      staticIp: "run-regional-https-lb-ip",
      proxy: "run-regional-https-lb-https-proxy",
      forwardingRule: "run-regional-https-lb-https-fw",
    },
    build: true,
    // FEAT-09 §2: the URL map answers 403 without the X-Origin-Verify header
    // (ORIGIN_VERIFY_TOKEN, src/config/shared/apicontainer.ts originVerify).
    // Needs the token; without it the setting does nothing.
    verifyOrigin: true,
    project: PROJECT_NAME,
    loadBalancerType: "REGIONAL",
    region: LOCATION,
    reserveStaticIp: true,
    protocol: "HTTPS",
    port: 443,
    networkTier: "PREMIUM",
    loadBalancingScheme: "EXTERNAL_MANAGED",

    // DNS settings
    dnsConfig: {
      subdomain: PUBLIC_DOMAIN,
      fqdn: `api.${PUBLIC_DOMAIN}`,
    },

    // SSL Configuration for Regional LB
    // CERTIFICATE_MANAGER: Google issues and renews the certificate
    //   (Certificate Manager, DNS authorization records in validationZone;
    //   needs features.dns and the Certificate Manager API)
    // IMPORT: uploads certificatePath / privateKeyPath
    managedSsl: {
      mode: "CERTIFICATE_MANAGER" as "CERTIFICATE_MANAGER" | "IMPORT",
      // Default: <project>-google-ssl-certificate-<LB name>
      certificateName: "run-regional-https-lb-cert",
      domains: [`api.${PUBLIC_DOMAIN}`],
      // CERTIFICATE_MANAGER: public zone of the DNS authorization records
      validationZone: PUBLIC_DOMAIN,
      // CERTIFICATE_MANAGER: DNS authorization name per domain
      // (default: <project>-google-dns-authorization-<LB name>-<domain>)
      dnsAuthorizationNames: {
        [`api.${PUBLIC_DOMAIN}`]: "run-regional-https-lb-dnsauth-api",
      } as Record<string, string>,
      // IMPORT: certificate files
      certificatePath: "./sslcerts/openssl/server.crt",
      privateKeyPath: "./sslcerts/openssl/server.key",
    },

    // Reference names for already registered certificate resources
    sslCertificateNames: ["regional-run-cert-resource"],

    backends: [
      {
        name: "run-https-backend",
        // serverlessNeg: Cloud Run backends / healthCheck: other backends
        names: { serverlessNeg: "run-https-backend-sneg" },
        protocol: "HTTP", // Backend (LB to Cloud Run) usually uses HTTP
        loadBalancingScheme: "EXTERNAL_MANAGED",
        cloudRunServiceName: "web-service-with-lb",
      },
    ],
    defaultBackendName: "run-https-backend",
  },
];
