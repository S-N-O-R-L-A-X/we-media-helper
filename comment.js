import * as E from "effect/Effect";
import { Schedule } from "effect";
import {
  TiebaServerError,
  TiebaClient,
  initClient,
  getClient,
  getUserInfo,
  addPost,
} from "tieba.js";
import { getUserThreadsByTimeRange } from "./user-posts.js";

initClient(new TiebaClient({ bduss: process.env.BDUSS ?? "" }));

/** 获取当前登录用户的 UID */
function getCurrentUserId() {
  return E.gen(function* () {
    if (process.env.TIEBA_UID) {
      const uid = Number(process.env.TIEBA_UID);
      if (uid > 0) return uid;
    }

    const client = getClient();
    const res = yield* client.postFormData(
      "/c/s/login",
      client.packRequest({ bdusstoken: client.bduss })
    );
    if (Number(res.error_code) === 0 && res?.user?.id) {
      return Number(res.user.id);
    }

    if (process.env.TIEBA_USERNAME) {
      const info = yield* getUserInfo(process.env.TIEBA_USERNAME);
      if (info?.id > 0) return info.id;
    }

    throw new Error("无法获取用户ID，请在 .env 中设置 TIEBA_UID 或 TIEBA_USERNAME");
  });
}

/** 获取当前用户最新 N 个主题帖（用户为贴主） */
function getCurrentUserLatestPosts(count = 10) {
  return E.gen(function* () {
    const uid = yield* getCurrentUserId();
    const posts = yield* getUserThreadsByTimeRange(uid, undefined, undefined, {
      maxPages: Math.max(1, Math.ceil(count / 60)),
    });
    return posts.slice(0, count);
  });
}

/** 获取当前用户一段时间内发布的所有主题帖（用户为贴主）
 *  @param startTime - 起始时间（Date、时间戳或日期字符串）
 *  @param endTime   - 结束时间（Date、时间戳或日期字符串） */
function getCurrentUserPostsByTimeRange(startTime, endTime) {
  return E.gen(function* () {
    const uid = yield* getCurrentUserId();
    return yield* getUserThreadsByTimeRange(uid, startTime, endTime);
  });
}

/** 只是“操作太频繁”，等一会儿可以重试 */
const RETRYABLE_CODES = new Set([220901]);
/** 出现这些字样说明账号被限制，继续请求只会加重处罚，必须立刻停下 */
const FATAL_HINTS = ["封禁", "封号", "禁止", "验证码", "登录", "异常", "受限"];

const RETRY_SCHEDULE = Schedule.whileInput(
  (err) => err instanceof TiebaServerError && RETRYABLE_CODES.has(Number(err.code)),
  Schedule.recurs(2, Schedule.exponential("30 seconds")),
);

function classifyError(error) {
  if (!(error instanceof TiebaServerError)) return "transient";
  if (RETRYABLE_CODES.has(Number(error.code))) return "retryable";
  const text = String(error.msg ?? "");
  if (FATAL_HINTS.some((hint) => text.includes(hint))) return "fatal";
  // 未知业务错误同样视为致命：不确认原因时不要继续刷请求
  return "fatal";
}

/** 两次回复之间的间隔，默认 30 秒，可用 COMMENT_INTERVAL_MS 调整 */
const COMMENT_INTERVAL_MS = Math.max(
  10000,
  Number(process.env.COMMENT_INTERVAL_MS ?? 30000) || 30000,
);
/** 单次运行最多回复多少条，避免短时间内大批量操作 */
const MAX_COMMENTS = Math.max(1, Number(process.env.MAX_COMMENTS ?? 5) || 5);

function sendBatchComment(posts, content) {
  return E.gen(function* () {
    const results = [];
    const failures = [];
    let aborted = false;
    let fatalError = null;

    for (const post of posts.slice(0, MAX_COMMENTS)) {
      if (!post) {
        failures.push({ post, error: new Error("没有找到贴子") });
        continue;
      }

      const result = yield* E.retry(
        addPost({
          fname: post.forumName,
          fid: post.forumId,
          tid: Number(post.threadId),
          content,
        }),
        { schedule: RETRY_SCHEDULE },
      ).pipe(
        E.catchAll((error) => {
          failures.push({ post, error });
          if (classifyError(error) === "fatal") {
            aborted = true;
            fatalError = error;
          }
          return E.succeed(null);
        }),
      );

      if (aborted) break;
      if (result) results.push(result);
      yield* E.sleep(COMMENT_INTERVAL_MS);
    }
    return { results, failures, aborted, fatalError };
  });
}

const sentences = ["你觉得如何呢？", "喜欢的话，不妨点个赞留个言支持一下哦～", "产品来源于三国杀官旗店"]

async function main() {
  try {
    const posts = await E.runPromise(getCurrentUserPostsByTimeRange(new Date("2026-12-28")));
    console.log(`待回复主题帖: ${posts.length} 个（本次最多 ${MAX_COMMENTS} 个）`);
    const result = await E.runPromise(sendBatchComment(posts, sentences[1]));
    console.log("评论成功:", JSON.stringify(result.results, null, 2));
    if (result.failures.length > 0) {
      console.log("失败跳过:", JSON.stringify(result.failures.map((f) => f.post?.threadId ?? null), null, 2));
      for (const f of result.failures) {
        console.error("失败原因:", f.post?.threadId ?? "-", f.error?.message ?? f.error);
      }
    }
    if (result.aborted) {
      console.error(
        "\n已中止本次运行：账号被贴吧限制，请先到贴吧 App/网页确认封禁或禁言状态，等待解封或申诉后再运行。",
      );
      console.error("首次致命错误:", result.fatalError?.message ?? result.fatalError);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error("Error:", error?.message ?? error);
    process.exitCode = 1;
  }
}

main();
