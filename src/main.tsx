import {
  RouterProvider,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from "@tanstack/react-router";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { ClerkProvider, useAuth } from "@clerk/react";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { readAuthConfig } from "./auth/config";
import { AuthBoundary } from "./auth/AuthBoundary";
import { ConfigError } from "./auth/ConfigError";
import { useAuthForConvex } from "./auth/useAuthForConvex";
import "./styles.css";
import "./workspace.css";

// The signed-out screen needs none of the workspace, so the shell and each page
// load on demand. Pages load on hover or focus, before the click lands.
const AppShell = lazyRouteComponent(() => import("./app/AppShell"), "AppShell");
const OverviewPage = lazyRouteComponent(() => import("./pages/OverviewPage"), "OverviewPage");
const DevelopPage = lazyRouteComponent(() => import("./pages/DevelopPage"), "DevelopPage");
const ProjectsPage = lazyRouteComponent(() => import("./pages/ProjectsPage"), "ProjectsPage");
const ScreenplayPage = lazyRouteComponent(() => import("./pages/ScreenplayPage"), "ScreenplayPage");
const App = lazyRouteComponent(() => import("./App"));
const DeliveryPage = lazyRouteComponent(() => import("./pages/DeliveryPage"), "DeliveryPage");
const SettingsPage = lazyRouteComponent(() => import("./pages/SettingsPage"), "SettingsPage");

const rootRoute = createRootRoute({ component: AppShell });
const overviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: OverviewPage,
});
const developRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/develop",
  // The active project is navigation state only; Convex remains authoritative
  // for access. `project` is validated as an optional string here so the router
  // owns `/develop?project=<id>` and back/forward restoration is SPA-native.
  validateSearch: (search: Record<string, unknown>): { project?: string } => ({
    project: typeof search.project === "string" ? search.project : undefined,
  }),
  component: DevelopPage,
});
const projectsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/projects",
  component: ProjectsPage,
});
const screenplayRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/screenplay",
  component: ScreenplayPage,
});
const chamberRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/compile",
  component: App,
});
const deliveryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/delivery",
  component: DeliveryPage,
});
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsPage,
});
const routeTree = rootRoute.addChildren([
  overviewRoute,
  developRoute,
  projectsRoute,
  screenplayRoute,
  chamberRoute,
  deliveryRoute,
  settingsRoute,
]);
const router = createRouter({ routeTree, defaultPreload: "intent" });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

/** Fetches the current page's code once Clerk reports a session, while the Convex
 * token and provisioning are still in flight. Its queries still wait for both. */
function WorkspacePreload() {
  const { isSignedIn } = useAuth();
  useEffect(() => {
    if (isSignedIn) void router.load();
  }, [isSignedIn]);
  return null;
}

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("GreenlightOS root element was not found.");
const root = createRoot(rootElement);

try {
  const config = readAuthConfig();
  const convex = new ConvexReactClient(config.convexUrl);
  root.render(
    <StrictMode>
      <ClerkProvider publishableKey={config.clerkPublishableKey} afterSignOutUrl="/">
        <WorkspacePreload />
        <ConvexProviderWithClerk client={convex} useAuth={useAuthForConvex}>
          <AuthBoundary>
            <RouterProvider router={router} />
          </AuthBoundary>
        </ConvexProviderWithClerk>
      </ClerkProvider>
    </StrictMode>,
  );
} catch (error) {
  root.render(
    <StrictMode>
      <ConfigError message={error instanceof Error ? error.message : String(error)} />
    </StrictMode>,
  );
}
