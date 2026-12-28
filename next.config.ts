import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The TikTok connector is a Node-only ESM package (ws + got + protobuf); keep it external.
  serverExternalPackages: ["tiktok-live-connector", "tiktok-live-proto", "tiktok-live-api-sdk", "tiktok-api-sdk", "ws", "got"],
};

export default nextConfig;
