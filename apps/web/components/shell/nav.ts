export interface NavTab { href: string; name: string }
export interface NavItem { href: string; name: string; /** Pages that share this sidebar entry, shown as tabs at the top of each of them. */ tabs?: NavTab[] }

/**
 * Six sidebar entries instead of fourteen. Related pages are tabs of one entry, so the sidebar says where you are in the job
 * (look at results, plan, research) and the tabs say which tool. Creative and Rules are not listed until they do something;
 * their pages still exist.
 */
export const NAV: { label: string; items: NavItem[] }[] = [
  { label: "Overview", items: [{ href: "/dashboard", name: "Home" }] },
  { label: "Analyze", items: [{ href: "/attribution", name: "Results", tabs: [{ href: "/attribution", name: "Ads vs real sales" }, { href: "/products", name: "Products" }] }] },
  { label: "Setup", items: [{ href: "/connections", name: "Connections" }, { href: "/strategy", name: "Money" }, { href: "/workspace", name: "Settings" }] },
];

/** The sidebar entry a path belongs to, if any. */
export function itemFor(path: string): NavItem | undefined {
  return NAV.flatMap((g) => g.items).find((i) => (i.tabs ?? [{ href: i.href }]).some((t) => path === t.href || path.startsWith(`${t.href}/`)));
}
