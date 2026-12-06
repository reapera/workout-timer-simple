import { feedToken, lockSecret, safeEqual } from "@/lib/auth";
import { NotionConfigError } from "@/lib/notion";
import { loadTraining } from "@/lib/training/notion";
import { homeNudge, localNow } from "@/lib/training/nudge";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ token: string }> };

const plain = (message: string, status = 200) =>
  new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/**
 * Today's reminder as plain text, for an iPhone Shortcut that runs when you
 * get home. Empty when there's nothing to do, so the shortcut can stay quiet.
 * Public to whoever has the link — the token is the key, as for the calendar.
 * `?tz=Asia/Jakarta` says whose "today" it is.
 */
export async function GET(request: Request, { params }: Context) {
  const { token } = await params;
  if (!safeEqual(token, await feedToken(lockSecret()))) return plain("Not found", 404);

  const { date, hour } = localNow(new URL(request.url).searchParams.get("tz"));
  try {
    const training = await loadTraining();
    if (training.status !== "ready") return plain("");
    return plain(homeNudge(training.data, date, hour));
  } catch (error) {
    if (error instanceof NotionConfigError) return plain("Notion isn't connected.", 503);
    // Stay quiet on a hiccup: a reminder that shows an error helps no one.
    return plain("", 502);
  }
}
