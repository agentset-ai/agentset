// only the `*Icon` names; lucide 1.x maps `dist/*` through its exports, so
// the declaration file is named in full
declare module "lucide-react" {
  export * from "lucide-react/dist/lucide-react.suffixed.d.ts";
}
