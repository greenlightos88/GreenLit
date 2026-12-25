import type { IconName } from "@/components/Icon";

export interface NavigationItem {
  label: string;
  shortLabel: string;
  to: "/overview" | "/develop" | "/projects" | "/screenplay" | "/compile" | "/delivery" | "/settings-sample";
  icon: IconName;
  description: string;
  /**
   * Set while a screen still renders sample content instead of the signed-in
   * creator's projects. Shown at the top of the screen; remove it in the change
   * that connects the screen to persisted data.
   */
  sampleNote?: string;
}

export const navigationItems: NavigationItem[] = [
  {
    label: "Home",
    shortLabel: "Home",
    to: "/overview",
    icon: "home",
    description: "Sample project overview",
    sampleNote: "This overview shows a sample project, not your work. Your own projects are on the home page.",
  },
  {
    label: "Develop",
    shortLabel: "Develop",
    to: "/develop",
    icon: "compile",
    description: "Turn ideas into approved story facts",
  },
  {
    label: "Projects",
    shortLabel: "Projects",
    to: "/projects",
    icon: "projects",
    description: "Browse sample projects",
    sampleNote: "These are sample projects and changes are not saved. Your own projects are on the home page.",
  },
  {
    label: "Screenplay",
    shortLabel: "Script",
    to: "/screenplay",
    icon: "script",
    description: "Explore a sample screenplay",
    sampleNote: "This is a sample screenplay. Edits here are not saved.",
  },
  {
    label: "Compilation",
    shortLabel: "Compile",
    to: "/compile",
    icon: "compile",
    description: "Preview document types with a sample project",
    sampleNote: "Documents here are built from a sample project. To build one from your own work, use Develop.",
  },
  {
    label: "Delivery Rooms",
    shortLabel: "Delivery",
    to: "/delivery",
    icon: "delivery",
    description: "Preview how sharing will work",
    sampleNote: "Sharing is not available yet. These rooms are samples, nothing is sent, and copied links do not work.",
  },
];

export const settingsItem: NavigationItem = {
  label: "Settings",
  shortLabel: "Settings",
  to: "/settings-sample",
  icon: "settings",
  description: "Workspace and account preferences",
  sampleNote: "Profile, members, billing, and integrations are samples. Changes here are not saved.",
};
