/** Active-route test shared by the navbar, side drawer and desktop rail. */
export function isNavActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === "/") return pathname === "/";
  if (href === "/home") return pathname === "/home" || pathname === "/";
  if (href === "/wallet") {
    // /wallet/settings and /wallet/find are their own entries
    if (
      pathname.startsWith("/wallet/settings") ||
      pathname.startsWith("/wallet/find")
    )
      return false;
    return pathname === "/wallet" || pathname.startsWith("/wallet/");
  }
  return pathname === href || pathname.startsWith(href + "/");
}
