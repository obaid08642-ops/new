import { callPatientApi } from "@/lib/api/upstream";

/**
 * The patient's saved articles (authenticated, no-store). Split out of articles-server.ts:
 * that module is imported by the static article pages, so it may not import upstream.ts
 * (which reads the request headers for SEC-5 client-IP forwarding). Only the dynamic Saved tab
 * (components-next/articles/saved-articles.tsx) imports this.
 */
export function getPatientArticleBookmarks(accessToken: string) { return callPatientApi("/articles/bookmarks/mine", {}, accessToken); }
