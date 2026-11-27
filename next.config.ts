import type { NextConfig } from "next";
import { polarisScriptUrl } from "./lib/polaris";

function contentSecurityPolicy(consolePage: boolean) {
  const dev = process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";
  const script = consolePage ? ` ${polarisScriptUrl}` : "";
  const polarisFonts = consolePage
    ? " https://cdn.shopify.com/static/fonts/inter/v4/ https://cdn.shopify.com/static/fonts/shopifyinter/v0/"
    : "";
  const polarisIcons = consolePage
    ? " https://cdn.shopify.com/shopifycloud/admin-ui-foundations/icons/"
    : "";
  return `default-src 'self'; script-src 'self' 'unsafe-inline'${dev}${script}; style-src 'self' 'unsafe-inline'${polarisFonts}; font-src 'self'${polarisFonts}; img-src 'self' data:; connect-src 'self'${polarisIcons}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`;
}

const config: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
          {
            key: "Content-Security-Policy",
            value: contentSecurityPolicy(false),
          },
        ],
      },
      {
        source: "/console",
        headers: [
          {
            key: "Content-Security-Policy",
            value: contentSecurityPolicy(true),
          },
        ],
      },
    ];
  },
};
export default config;
