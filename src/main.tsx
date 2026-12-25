import {
  Outlet,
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
import { Trouble } from "./workspace/Trouble";
import "./styles.css";

// The signed-out screen needs none of the workspace, so the shell and each page
// load on demand. Pages load on hover or focus, before the click lands.
const WorkspaceShell = lazyRouteComponent(() => import("./workspace/WorkspaceShell"), "WorkspaceShell");
const HomePage = lazyRouteComponent(() => import("./workspace/HomePage"), "HomePage");
const ProjectPage = lazyRouteComponent(() => import("./workspace/ProjectPage"), "ProjectPage");
const WritePage = lazyRouteComponent(() => import("./writing/WritePage"), "WritePage");
const WorkspaceSettings = lazyRouteComponent(() => import("./workspace/SettingsPage"), "SettingsPage");
// Earlier screens. All but Develop show sample content. They are listed in Settings.
const AppShell = lazyRouteComponent(() => import("./app/AppShell"), "AppShell");
const OverviewPage = lazyRouteComponent(() => import("./pages/OverviewPage"), "OverviewPage");
const DevelopPage = lazyRouteComponent(() => import("./pages/DevelopPage"), "DevelopPage");
const ProjectsPage = lazyRouteComponent(() => import("./pages/ProjectsPage"), "ProjectsPage");
const ScreenplayPage = lazyRouteComponent(() => import("./pages/ScreenplayPage"), "ScreenplayPage");
const App = lazyRouteComponent(() => import("./App"));
const DeliveryPage = lazyRouteComponent(() => import("./pages/DeliveryPage"), "DeliveryPage");
const SettingsPage = lazyRouteComponent(() => import("./pages/SettingsPage"), "SettingsPage");

const rootRoute = createRootRoute({ component: Outlet });
const workspaceRoute = createRoute({ getParentRoute: () => rootRoute, id: "workspace", component: WorkspaceShell });
const homeRoute = createRoute({ getParentRoute: () => workspaceRoute, path: "/", component: HomePage });
const projectRoute = createRoute({ getParentRoute: () => workspaceRoute, path: "/p/$projectId", component: ProjectPage });
const writeRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/p/$projectId/write/$documentId",
  component: WritePage,
  // Opens at a scene, or at a passage in it, so a fact can lead back to the words behind it.
  validateSearch: (search: Record<string, unknown>): { scene?: number; quote?: string } => ({
    ...(Number(search.scene) > 0 ? { scene: Number(search.scene) } : {}),
    ...(typeof search.quote === "string" && search.quote ? { quote: search.quote } : {}),
  }),
});
const workspaceSettingsRoute = createRoute({ getParentRoute: () => workspaceRoute, path: "/settings", component: WorkspaceSettings });

const earlierRoute = createRoute({ getParentRoute: () => rootRoute, id: "earlier", component: AppShell });
const overviewRoute = createRoute({
  getParentRoute: () => earlierRoute,
  path: "/overview",
  component: OverviewPage,
});
const developRoute = createRoute({
  getParentRoute: () => earlierRoute,
  path: "/develop",
  component: DevelopPage,
});
const projectsRoute = createRoute({
  getParentRoute: () => earlierRoute,
  path: "/projects",
  component: ProjectsPage,
});
const screenplayRoute = createRoute({
  getParentRoute: () => earlierRoute,
  path: "/screenplay",
  component: ScreenplayPage,
});
const chamberRoute = createRoute({
  getParentRoute: () => earlierRoute,
  path: "/compile",
  component: App,
});
const deliveryRoute = createRoute({
  getParentRoute: () => earlierRoute,
  path: "/delivery",
  component: DeliveryPage,
});
const settingsRoute = createRoute({
  getParentRoute: () => earlierRoute,
  path: "/settings-sample",
  component: SettingsPage,
});
const routeTree = rootRoute.addChildren([
  workspaceRoute.addChildren([homeRoute, projectRoute, writeRoute, workspaceSettingsRoute]),
  earlierRoute.addChildren([
    overviewRoute,
    developRoute,
    projectsRoute,
    screenplayRoute,
    chamberRoute,
    deliveryRoute,
    settingsRoute,
  ]),
]);
const router = createRouter({ routeTree, defaultPreload: "intent", defaultErrorComponent: Trouble, defaultNotFoundComponent: () => <Trouble /> });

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
  // Missing/invalid configuration must fail with a clear message, not a blank page.
  root.render(
    <StrictMode>
      <ConfigError message={error instanceof Error ? error.message : String(error)} />
    </StrictMode>,
  );
}
