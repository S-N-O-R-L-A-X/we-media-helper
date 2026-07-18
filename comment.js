import * as E from "effect/Effect";
import { Schedule } from "effect";
import {
  TiebaServerError,
  TiebaClient,
  initClient,
  getClient,
  getUserPost,
  getUserInfo,
  addPost,
} from "tieba.js";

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
    const posts = yield* getUserPost(uid, [1, 100], true);
    const seen = new Set();
    return posts
      .filter((p) => !p.affiliated)
      .filter((p) => {
        const key = p.forumId + '|' + p.title;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, count);
  });
}

/** 获取当前用户一段时间内发布的所有主题帖（用户为贴主）
 *  @param startTime - 起始时间（Date、时间戳或日期字符串）
 *  @param endTime   - 结束时间（Date、时间戳或日期字符串） */
function getCurrentUserPostsByTimeRange(startTime, endTime) {
  function toTs(t, fallback) {
    if (t == null) return fallback;
    if (t instanceof Date) return Math.floor(t.getTime() / 1000);
    if (typeof t === "number") return Math.floor(t);
    return Math.floor(new Date(t).getTime() / 1000);
  }
  return E.gen(function* () {
    const uid = yield* getCurrentUserId();
    const start = toTs(startTime, 0);
    const end = toTs(endTime, Math.floor(Date.now() / 1000));
    const result = [];

    for (let page = 1; page <= 200; page++) {
      const posts = yield* getUserPost(uid, page, true);
      if (!posts || posts.length === 0) break;

      const matched = posts.filter(
        (p) => !p.affiliated && p.createTime >= start && p.createTime <= end,
      );
      result.push(...matched);

      const oldest = posts[posts.length - 1];
      if (oldest.createTime < start) break;
    }

    const seen = new Set();
    return result.filter((p) => {
      const key = p.forumId + '|' + p.title;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });
}

const RETRY_SCHEDULE = Schedule.whileInput(
  (err) => err instanceof TiebaServerError && err.code === 220901,
  Schedule.recurs(3, Schedule.exponential("5 seconds")),
);

function sendBatchComment(posts, content) {
  return E.gen(function* () {
    const results = [];
    for (const post of posts) {
      if (!post) throw new Error("没有找到贴子");

      const result = yield* E.retry(
        addPost({
          fname: post.forumName,
          fid: post.forumId,
          tid: Number(post.threadId),
          content,
        }),
        { schedule: RETRY_SCHEDULE },
      );
      results.push(result);
      yield* E.sleep("5 seconds");
    }
    return results;
  });
}

const sentences=["你觉得如何呢？"]

async function main() {
  try {
    const posts = await E.runPromise(getCurrentUserPostsByTimeRange(new Date("2026-06-25")));
    const result = await E.runPromise(sendBatchComment(posts, "你觉得如何呢？"));
    console.log("评论成功:", JSON.stringify(result, null, 2));
  } catch (error) {
    console.error("Error:", error);
  }
}

main();
