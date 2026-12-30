import * as E from "effect/Effect";
import { TiebaServerError, getClient, getForumName } from "tieba.js";

// tieba.js 的公开 API 里，getProfile 固定只取第 1 页（pn=1），
// 而 getUserPost 取的是“回复”流（isThread=0），都不是这里要的“主题帖分页”。
// 因此复用包内同一份 ProfileReqIdl / ProfileResIdl 来请求资料页的 postList。
const sdkEntry = import.meta.resolve("tieba.js");
const { ProfileReqIdl } = await import(
  new URL("./generated/ProfileReqIdl.js", sdkEntry)
);
const { ProfileResIdl } = await import(
  new URL("./generated/ProfileResIdl.js", sdkEntry)
);
const { CLIENT_TYPE, CLIENT_VERSION } = await import(
  new URL("./core/http.js", sdkEntry)
);

const DEFAULT_MAX_PAGES = 200;

function toUnixSeconds(value, fallback) {
  if (value == null) return fallback;
  if (value instanceof Date) return Math.floor(value.getTime() / 1000);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return fallback;
    // 兼容毫秒时间戳
    return Math.floor(value > 1e12 ? value / 1000 : value);
  }
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? fallback : Math.floor(ms / 1000);
}

/** 请求资料页的一页主题帖（每页 60 条，按发帖时间倒序） */
function fetchProfilePage(uid, pn) {
  const client = getClient();
  const data = {
    needPostCount: 1,
    pn,
    uid: String(uid),
    common: { ClientType: CLIENT_TYPE, ClientVersion: CLIENT_VERSION },
  };
  const req = ProfileReqIdl.encode(ProfileReqIdl.fromPartial({ data })).finish();

  return client.postProtobuf("/c/u/user/profile?cmd=303012", req).pipe(
    E.map((buf) => {
      const res = ProfileResIdl.decode(buf);
      if (res.error?.errorno) {
        throw new TiebaServerError(
          res.error.errorno,
          res.error.errmsg ?? "",
        );
      }
      return res.data;
    }),
  );
}

function toUserPost(post) {
  return {
    forumId: Number(post.forumId),
    forumName: post.forumName,
    title: post.title,
    threadId: post.threadId,
    postId: post.postId,
    cid: post.postId,
    createTime: Number(post.createTime),
    affiliated: false,
    content: "",
    replyNum: post.replyNum,
  };
}

function resolveForumNames(posts) {
  return E.gen(function* () {
    if (posts.length === 0) return posts;

    const ids = [...new Set(posts.map((p) => p.forumId))];
    const names = yield* E.all(
      ids.map((id) =>
        getForumName(id).pipe(E.catchAll(() => E.succeed(""))),
      ),
      { concurrency: 5 },
    );
    const byId = new Map(ids.map((id, i) => [id, names[i]]));

    for (const post of posts) {
      if (!post.forumName) post.forumName = byId.get(post.forumId) ?? "";
    }
    return posts;
  });
}

/**
 * 返回指定用户在一段时间内发布的全部主题帖（不含回复）。
 *
 * 数据来自 ProfileResIdl.data.postList，按 pn 翻页；服务端每页 60 条，
 * 并按主题帖的 createTime 严格倒序，因此某页最后一条早于 start 时即可停止。
 *
 * @param {number|string} uid 贴吧 UID
 * @param {Date|number|string} [startTime] 起始时间；数字默认按 Unix 秒，>1e12 视为毫秒
 * @param {Date|number|string} [endTime] 结束时间；默认当前时间
 * @param {{ maxPages?: number, resolveForumNames?: boolean }} [options]
 * @returns {E.Effect<Array<{
 *   forumId: number, forumName: string, title: string, threadId: string,
 *   postId: string, cid: string, createTime: number, affiliated: false,
 *   content: string, replyNum: number
 * }>, unknown, never>}
 */
export function getUserThreadsByTimeRange(
  uid,
  startTime,
  endTime,
  options = {},
) {
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  const shouldResolveForumNames = options.resolveForumNames ?? true;

  return E.gen(function* () {
    const userId = Number(uid);
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new Error(`无效的 UID: ${uid}`);
    }

    const start = toUnixSeconds(startTime, 0);
    const end = toUnixSeconds(endTime, Math.floor(Date.now() / 1000));
    if (start > end) {
      throw new Error("startTime 不能晚于 endTime");
    }

    const byThread = new Map();
    for (let pn = 1; pn <= maxPages; pn++) {
      const data = yield* fetchProfilePage(userId, pn);
      const pagePosts = data?.postList ?? [];
      if (pagePosts.length === 0) break;

      for (const post of pagePosts) {
        const createTime = Number(post.createTime);
        if (createTime < start || createTime > end) continue;
        if (!byThread.has(post.threadId)) {
          byThread.set(post.threadId, toUserPost(post));
        }
      }

      const oldest = Number(pagePosts[pagePosts.length - 1].createTime);
      if (oldest < start) break;
    }

    const posts = [...byThread.values()].sort(
      (a, b) => b.createTime - a.createTime,
    );
    if (shouldResolveForumNames) {
      yield* resolveForumNames(posts);
    }
    return posts;
  });
}
