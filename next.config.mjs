/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // pg-boss is loaded by the server at run time, not bundled.
  serverExternalPackages: ["pg-boss"],
};

export default nextConfig;
