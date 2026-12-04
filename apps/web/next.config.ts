import type { NextConfig } from "next"

// Baseline security headers for every route. No Content-Security-Policy yet:
// a strict CSP needs per-request nonces for Next's inline scripts (and
// 'unsafe-eval' in dev) plus allowances for Supabase (https + wss realtime),
// the API origin and OSM tiles — tracked separately so it can be tested
// against every page rather than risk breaking the app here.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Clickjacking: the app is never meant to be framed.
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
]

const nextConfig: NextConfig = {
  transpilePackages: ["@frame/validators"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }]
  },
  webpack: (config) => {
    // Workspace packages use NodeNext-style ".js" specifiers for ".ts"
    // sources; webpack needs the alias to resolve them.
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js"],
    }
    return config
  },
}

export default nextConfig
