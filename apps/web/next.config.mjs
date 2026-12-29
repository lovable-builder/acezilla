/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  async headers() {
    return [{
      source: "/(.*)",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
      ],
    }];
  },
  // Old links to /copy go straight to the first view before the page loads, so the page never opens blank.
  async redirects() {
    return [{ source: "/copy", destination: "/copy/listing", permanent: false }];
  },
  // Tabs you opened in the last 30 seconds reopen from the browser's memory, with no request at all.
  // Saving anything (a form, a button) and the live pages' own refresh still fetch fresh data.
  experimental: { staleTimes: { dynamic: 30 } },
  transpilePackages: ["@acezilla/connectors", "@acezilla/llm", "@acezilla/models", "@acezilla/notify", "@acezilla/seo"],
};
