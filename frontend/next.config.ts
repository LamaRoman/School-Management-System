import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      { source: "/student/:path*", destination: "/", permanent: false },
      { source: "/parent/:path*", destination: "/", permanent: false },
      { source: "/admin/parents/:path*", destination: "/admin/students", permanent: false },
      { source: "/admin/results", destination: "/admin/report-reprint", permanent: false },
    ];
  },
  // Dev-only proxy to local backend. In production, NEXT_PUBLIC_API_URL points directly to the API subdomain.
  async rewrites() {
    if (process.env.NODE_ENV !== "development") return [];
    return [
      {
        source: "/api/:path*",
        destination: "http://localhost:4000/:path*",
      },
    ];
  },
};

export default nextConfig;