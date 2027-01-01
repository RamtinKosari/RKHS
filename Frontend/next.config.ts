import path from "node:path"

/**
 * Backend host the Next.js frontend proxies `/api/*` requests to.
 * Override at runtime with `BACKEND_HOST=192.168.1.10:5000 npm run dev`.
 */
const backendHost =
  process.env.BACKEND_HOST ||
  (process.env.NEXT_PUBLIC_BACKEND_HOST as string | undefined) ||
  "localhost:5000"

const extraDevOrigins = (process.env.RKHS_DEV_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean)

const nextConfig = {
  allowedDevOrigins: ["localhost", "127.0.0.1", "192.168.1.102", "102.168.1.102", "192.168.1.103", ...extraDevOrigins],
  turbopack: {
    root: path.resolve(__dirname),
  },
  // Proxy every `/api/*` request to Flask on port 5000. This means the
  // frontend can always use relative URLs — no API_BASE, no port
  // confusion, no cross-origin hassle. The rewrite keeps the `/api/`
  // prefix so backend route definitions don't change.
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `http://${backendHost}/api/:path*`,
      },
    ]
  },
}

module.exports = nextConfig
