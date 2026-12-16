import { pageMeta } from "@/lib/seo";
import type { Metadata } from "next";
import { GalleryClient } from "./gallery-client";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Gallery — sol.new",
    description:
      "A spherical gallery of tokens launched on sol.new. Drag to orbit, click a token to open it.",
    path: "/gallery",
  }),
};

export default function GalleryPage() {
  return <GalleryClient />;
}
