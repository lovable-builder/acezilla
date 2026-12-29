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
  transpilePackages: ["@acezilla/connectors", "@acezilla/llm", "@acezilla/models", "@acezilla/notify", "@acezilla/seo"],
};
