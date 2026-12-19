import { extname } from "node:path";
import {
  SUPPORTED_EXTENSIONS,
  SUPPORTED_MIME_TYPES,
  SUPPORTED_MIME_TYPES_PREFIXES,
} from "@/lib/file-types";

export const isContentTypeSupported = (contentType: string): boolean => {
  return (
    SUPPORTED_MIME_TYPES.includes(contentType) ||
    SUPPORTED_MIME_TYPES_PREFIXES.some((prefix) =>
      contentType.startsWith(prefix),
    )
  );
};

export const isFileExtensionSupported = (fileName: string): boolean => {
  const ext = extname(fileName).toLowerCase();
  return SUPPORTED_EXTENSIONS.includes(ext);
};
