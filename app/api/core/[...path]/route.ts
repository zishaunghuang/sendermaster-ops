import { assertOrigin, errorResponse, HttpError, session } from "../../../../lib/auth";
import { core, submitCommand, createReview } from "../../../../lib/core";
async function proxy(
  req: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  try {
    const { path } = await context.params;
    const joined = path.join("/");
    const billingRead = /^billing\/(catalog|organization\/[a-zA-Z0-9_-]+)$/.test(joined);
    const billingWrite = /^billing\/(prices\/(draft|publish|retire)|preview|confirm|manage|grant|sync)$/.test(joined);
    const quotaRead = /^quotas\/organization\/[a-zA-Z0-9_-]+$/.test(joined);
    const quotaPreview = joined === "quotas/preview";
    const quotaConfirm = joined === "quotas/confirm";
    const quotaWrite = quotaPreview || quotaConfirm;
    if (
      !billingRead && !billingWrite && !quotaRead && !quotaWrite && !/^(overview|organizations|organizations\/[a-zA-Z0-9_-]+|tasks|alerts|operations|operations\/[a-zA-Z0-9_-]+|reviews|commands)$/.test(
        joined,
      )
    )
      throw new HttpError(404, "接口不存在");
    if (req.method === "POST") {
      assertOrigin(req);
      if (!billingWrite && !quotaWrite && !["reviews", "commands"].includes(joined))
        throw new HttpError(405, "不支持该操作");
    }
    if (req.method === "GET" && (billingWrite || quotaWrite)) throw new HttpError(405, "不支持该操作");
    if (req.method === "POST" && (billingWrite || quotaWrite)) await session(true, !quotaPreview);
    const url = new URL(req.url);
    if (req.method === "POST" && joined === "commands")
      return Response.json(await submitCommand(await req.json()));
    if (req.method === "POST" && joined === "reviews")
      return Response.json(await createReview(await req.json()));
    return Response.json(
      await core(
        `/v2/internal/ops/${joined}${quotaWrite ? "" : url.search}`,
        req.method,
        req.method === "POST" ? await req.json() : undefined,
      ),
    );
  } catch (e) {
    return errorResponse(e);
  }
}
export const GET = proxy;
export const POST = proxy;
