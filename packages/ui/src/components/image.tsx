import type { ComponentProps } from "react";

export type ImageProps = Omit<ComponentProps<"img">, "alt" | "src"> & {
  src: string;
  alt: string;
};

/**
 * A plain `<img>` with the defaults next/image rendered for unoptimized
 * sources (lazy, async decoding, alt text hidden while loading), so it can
 * replace next/image without a visual change and without a framework.
 */
export function Image({
  loading = "lazy",
  decoding = "async",
  style,
  alt,
  ...props
}: ImageProps) {
  return (
    <img
      alt={alt}
      loading={loading}
      decoding={decoding}
      style={{ color: "transparent", ...style }}
      {...props}
    />
  );
}
