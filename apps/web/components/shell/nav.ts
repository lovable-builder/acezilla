export type IconName = "globe" | "home" | "trend" | "trophy" | "radar" | "search" | "chart" | "target" | "box" | "check" | "plug" | "tag" | "coins" | "users" | "copy";
export interface NavItem { href: string; name: string; icon: IconName; /** Shown only when the page has data (see lib/presence). */ needsData?: boolean; /** Other paths that belong to this entry. */ match?: string[] }
export interface NavGroup { label: string; items: NavItem[] }

/** The menu. Entries marked needsData stay hidden until their table has rows, so nothing in the menu opens on an empty page. */
export const NAV: NavGroup[] = [
  { label: "Intelligence", items: [
    { href: "/dashboard", name: "Overview", icon: "home" },
    { href: "/trends/explore", name: "Market research", icon: "search" },
    { href: "/competitors", name: "Competitor research", icon: "users" },
    { href: "/trends/radar", name: "Trend radar", icon: "radar", match: ["/trends/abroad"] },
    { href: "/trends", name: "Trends", icon: "trend", needsData: true },
    { href: "/trends/best-sellers", name: "Best sellers", icon: "trophy", needsData: true },
    { href: "/trends/ads", name: "Competitor ads", icon: "target" },
    { href: "/copy", name: "Copy", icon: "copy" },
  ] },
  { label: "Growth", items: [
    { href: "/seo", name: "SEO & AI search", icon: "globe", needsData: true },
    { href: "/plan", name: "Media plan", icon: "coins" },
    { href: "/decisions", name: "Budget drafts", icon: "check", needsData: true, match: ["/decisions/history"] },
    { href: "/sales", name: "Sales", icon: "chart", needsData: true, match: ["/sales/hit-rate"] },
    { href: "/attribution", name: "Ads vs real sales", icon: "target", needsData: true },
    { href: "/products", name: "Products", icon: "box", needsData: true },
  ] },
  { label: "Setup", items: [
    { href: "/connections", name: "Connections", icon: "plug" },
    { href: "/connections/scanner", name: "Scanner", icon: "radar" },
    { href: "/setup", name: "Categories", icon: "tag" },
    { href: "/strategy", name: "Money", icon: "coins" },
    { href: "/workspace", name: "Workspace", icon: "users" },
  ] },
];

/** Sub-pages shown as tabs at the top of a section, only those with data. */
export const TABS: Record<string, { href: string; name: string; /** Shown even before its page has data. */ always?: boolean }[]> = {
  "/trends/radar": [{ href: "/trends/radar", name: "Here now", always: true }, { href: "/trends/abroad", name: "Coming from abroad", always: true }],
  "/copy": [{ href: "/copy/listing", name: "Copy a best seller", always: true }, { href: "/copy/ad", name: "Copy an ad", always: true }],
  "/sales": [{ href: "/sales", name: "By category" }, { href: "/sales/hit-rate", name: "Hit rate" }],
  "/decisions": [{ href: "/decisions", name: "Drafts" }, { href: "/decisions/history", name: "History" }],
};

const under = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

/** The menu entry a path belongs to: the longest matching href wins, so /trends/best-sellers is not Trends. */
export function itemFor(path: string): NavItem | undefined {
  const all = NAV.flatMap((g) => g.items);
  return all
    .filter((i) => under(path, i.href) || (i.match ?? []).some((m) => under(path, m)))
    .sort((a, b) => b.href.length - a.href.length)[0];
}
