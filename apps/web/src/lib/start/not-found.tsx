import NotFoundPage from "@/components/not-found-page";

/**
 * not-found.tsx: the 404 page, kept out of search indexes (Next adds the
 * robots tag to its 404 responses by itself; React hoists it to the head).
 */
export function NotFound() {
  return (
    <>
      <meta name="robots" content="noindex" />
      <NotFoundPage />
    </>
  );
}
