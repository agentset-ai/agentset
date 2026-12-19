"use client";

export default function HostingNotFound() {
  return (
    <main className="grid min-h-screen place-items-center px-6 py-24 sm:py-32 lg:px-8">
      <div className="text-center">
        <p className="text-base font-semibold text-primary">404</p>
        <h1 className="mt-4 text-5xl font-semibold tracking-tight text-balance sm:text-7xl">
          Not Found
        </h1>

        <p className="mt-6 text-lg font-medium text-pretty text-secondary-foreground sm:text-xl/8">
          The hosting you are looking for does not exist.
        </p>
      </div>
    </main>
  );
}
