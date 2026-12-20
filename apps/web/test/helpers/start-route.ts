/**
 * Calls a Start server route (src/routes/**) in process: its handler for
 * the request's method, else its `ANY` handler, as Start dispatches them.
 */
type Handler = (ctx: { request: Request }) => Response | Promise<Response>;

interface ServerRoute {
  options: unknown;
}

export const routeHandlers = (route: ServerRoute) =>
  (route.options as { server: { handlers: Partial<Record<string, Handler>> } })
    .server.handlers;

export const callRoute = async (route: ServerRoute, request: Request) => {
  const handlers = routeHandlers(route);
  const handler = handlers[request.method] ?? handlers.ANY;
  if (!handler) throw new Error(`no ${request.method} handler`);
  return handler({ request });
};
