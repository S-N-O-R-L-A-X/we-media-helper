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

const RETRY_SCHEDULE = Schedule.whileInput(
  (err) => err instanceof TiebaServerError && err.code === 220901,
  Schedule.recurs(3, Schedule.exponential("5 seconds")),
);

function sendBatchComment(posts, content) {
  return E.gen(function* () {
    const results = [];
    const failures = [];
    for (const post of posts) {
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
          return E.succeed(null);
        }),
      );
      if (result) results.push(result);
      yield* E.sleep("10 seconds");
    }
    return { results, failures };
  });
}

const sentences = ["你觉得如何呢？", "喜欢的话，不妨点个赞留个言支持一下哦～", "产品来源于三国杀官旗店"]

async function main() {
  try {
    const posts = await E.runPromise(getCurrentUserPostsByTimeRange(new Date("2026-12-28")));
    const result = await E.runPromise(sendBatchComment(posts, sentences[1]));
    console.log("评论成功:", JSON.stringify(result.results, null, 2));
    if (result.failures.length > 0) {
      console.log("失败跳过:", JSON.stringify(result.failures.map((f) => f.post.threadId), null, 2));
      for (const f of result.failures) {
        console.error("失败原因:", f.post.threadId, f.error);
      }
    }
  } catch (error) {
    console.error("Error:", error);
  }
}

main();
