import type { MetadataRoute } from "next";
import { manifestData } from "@/lib/site-files";

export default function manifest(): MetadataRoute.Manifest {
  return manifestData;
}
