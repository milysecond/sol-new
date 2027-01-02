import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  // The wallet adapter UI must share one React context with WalletProvider.
  webpack(config) {
    config.resolve.alias = {
      ...config.resolve.alias,
      "@solana/wallet-adapter-react$": path.resolve(process.cwd(), "node_modules/@solana/wallet-adapter-react"),
    };
    return config;
  },
  // dev.sol.new removed (audit H2): subdomains share the sol.new passkey rpId.
  allowedDevOrigins: ["192.168.1.105"],
  // Keep fat browser/WASM stacks out of the Cloudflare Worker bundle
  serverExternalPackages: [
    "privacycash",
    "@lightprotocol/hasher.rs",
    "three",
    "gsap",
    "canvas-confetti",
  ],
  // /ring proves zero-knowledge proofs in a worker. Document-Isolation-Policy
  // (Chrome 137+) gives it crossOriginIsolated for threaded proving without
  // COOP/COEP; other browsers fall back to single-threaded proving.
  async headers() {
    return [
      { source: "/ring", headers: [{ key: "Document-Isolation-Policy", value: "isolate-and-credentialless" }] },
      { source: "/ring/:path*", headers: [{ key: "Document-Isolation-Policy", value: "isolate-and-credentialless" }] },
    ];
  },
  // WebAuthn Related Origin Requests: browsers fetch
  // https://sol.new/.well-known/webauthn (rpId host) to learn which related
  // origins may use the sol.new passkey. Served by /api/well-known/webauthn.
  async rewrites() {
    return [
      {
        source: "/.well-known/webauthn",
        destination: "/api/well-known/webauthn",
      },
    ];
  },
  async redirects() {
    return [
      { source: "/fairs", destination: "/fair/launches", permanent: true },
      {
        source: "/launch/:mint",
        destination: "/token/:mint",
        permanent: true,
      },
      {
        source: "/dev",
        destination: "https://dev.sol.new",
        permanent: false,
      },
      {
        source: "/learn",
        destination: "https://learn.sol.new",
        permanent: false,
      },
      {
        source: "/playbook",
        destination: "https://starter.sol.new",
        permanent: false,
      },
      {
        source: "/meme",
        destination: "/memes",
        permanent: false,
      },
      {
        source: "/frame",
        destination: "/home",
        permanent: true,
      },
      {
        source: "/frame/:path*",
        destination: "/home",
        permanent: true,
      },
      { source: "/copyright", destination: "/privacy", permanent: true },
      { source: "/about", destination: "/", permanent: true },
      { source: "/blog", destination: "/whats-new", permanent: true },
      { source: "/blog/:path*", destination: "/whats-new", permanent: true },
      { source: "/contact", destination: "/", permanent: true },
      { source: "/faq", destination: "/docs", permanent: true },
      { source: "/pricing", destination: "/docs", permanent: true },
      { source: "/login", destination: "/wallet", permanent: true },
      { source: "/signup", destination: "/wallet", permanent: true },
      { source: "/app", destination: "/", permanent: true },
      { source: "/apps", destination: "/", permanent: true },
      { source: "/create-token", destination: "/token", permanent: true },
      { source: "/mint", destination: "/token", permanent: true },
      { source: "/airdrop", destination: "/get", permanent: true },
      { source: "/faucet", destination: "/get", permanent: true },
      { source: "/dao", destination: "/multisig", permanent: true },
      { source: "/nft/create", destination: "/nft", permanent: true },
      { source: "/wallet/create", destination: "/wallet", permanent: true },
      { source: "/wallet/new", destination: "/wallet", permanent: true },
      { source: "/get/wallet", destination: "/wallet/get", permanent: true },
      { source: "/sitemap", destination: "/sitemap.xml", permanent: true },
      { source: "/docs/intro", destination: "/docs", permanent: true },
      { source: "/docs/getting-started", destination: "/docs", permanent: true },
      { source: "/en", destination: "/", permanent: true },
      { source: "/en/:path*", destination: "/:path*", permanent: true },
    ];
  },
};

export default nextConfig;
