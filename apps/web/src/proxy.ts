import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });

          supabaseResponse = NextResponse.next({
            request,
          });

          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options);
          });
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const protectedPage = request.nextUrl.pathname === "/" || request.nextUrl.pathname.startsWith("/admin");

  if (!user && protectedPage) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/auth/login";

    return NextResponse.redirect(loginUrl);
  }

  // Two-factor login on, but the code wasn't entered yet.
  if (user && protectedPage && user.factors?.some((factor) => factor.status === "verified")) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const payload = session?.access_token?.split(".")[1];
    let aal: unknown = null;

    try {
      aal = payload ? JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))).aal : null;
    } catch {
      aal = null;
    }

    if (aal !== "aal2") {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = "/auth/login";
      // Keep a group invite link (?join=) for after the code.
      const join = request.nextUrl.searchParams.get("join");
      loginUrl.search = join ? `?mfa=1&join=${encodeURIComponent(join)}` : "?mfa=1";

      return NextResponse.redirect(loginUrl);
    }
  }

  return supabaseResponse;
}
  export const config = {
  // Static PWA files don't need a session check.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|icons/).*)"],
};
