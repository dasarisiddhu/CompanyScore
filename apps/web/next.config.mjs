/** @type {import("next").NextConfig} */
const nextConfig = {
  output: "standalone",
  transpilePackages: ["@companyscore/shared-types"],
};

export default nextConfig;
