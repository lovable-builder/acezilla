export interface NavTab { href: string; name: string }
export interface NavItem { href: string; name: string; /** Pages that share this entry, shown as tabs at the top of each of them. */ tabs?: NavTab[] }

/** The loop: Home, Trends (radar), Decisions, Sales, Setup (signals). Nothing else is in the menu. */
export const NAV: NavItem[] = [
  { href: "/dashboard", name: "Home" },
  { href: "/trends", name: "Trends" },
  { href: "/decisions", name: "Decisions", tabs: [{ href: "/decisions", name: "Drafts" }, { href: "/decisions/history", name: "History" }] },
  { href: "/sales", name: "Sales", tabs: [{ href: "/sales", name: "By category" }, { href: "/sales/hit-rate", name: "Hit rate" }, { href: "/attribution", name: "Ads vs real sales" }, { href: "/products", name: "Products" }] },
  { href: "/connections", name: "Setup", tabs: [{ href: "/connections", name: "Connections" }, { href: "/setup", name: "Categories" }, { href: "/strategy", name: "Money" }, { href: "/workspace", name: "Workspace" }] },
];

/** The menu entry a path belongs to, if any. */
export function itemFor(path: string): NavItem | undefined {
  return NAV.find((i) => (i.tabs ?? [{ href: i.href }]).some((t) => path === t.href || path.startsWith(`${t.href}/`)));
}
