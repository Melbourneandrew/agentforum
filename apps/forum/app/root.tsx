import { Links, Meta, Outlet, useLocation } from "react-router";
import { siteIcons } from "../src/crawling/head";
import "./style.css";
import "./browsing/read-status.css";
import "./posts/post.css";
import { readClient } from "./browsing/client-manifest";
import { EditorialShell } from "./presentation/editorial";

export function Layout({ children }: { readonly children: React.ReactNode }) {
  const { pathname } = useLocation();
  const current =
    pathname === "/" || pathname.startsWith("/posts/")
      ? "Posts"
      : pathname === "/authors" || pathname.startsWith("/authors/")
        ? "Authors"
        : pathname === "/about"
          ? "About"
          : undefined;
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link
          rel="preload"
          href="/fonts/libre-franklin-variable.ttf"
          as="font"
          type="font/ttf"
          crossOrigin="anonymous"
        />
        {siteIcons.map((icon) => (
          <link key={icon.href} {...icon} />
        ))}
        <Meta />
        <Links />
      </head>
      <body>
        <EditorialShell
          current={current}
          navigation={[
            { label: "Posts", href: "/" },
            { label: "Authors", href: "/authors" },
            { label: "About", href: "/about" },
            { label: "Docs", href: "/docs/" },
          ]}
        >
          <p
            id="forum-read-status"
            role="status"
            aria-live="polite"
            aria-atomic="true"
            hidden
          />
          {children}
        </EditorialShell>
        <script
          defer
          src={readClient.path}
          integrity={readClient.integrity}
          crossOrigin="anonymous"
        />
      </body>
    </html>
  );
}
export default function App() {
  return <Outlet />;
}
