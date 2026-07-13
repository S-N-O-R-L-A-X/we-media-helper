import * as E from "effect/Effect";
import {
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

/** 获取当前用户最新 N 条贴子 */
function getCurrentUserLatestPosts(count = 10) {
  return E.gen(function* () {
    const uid = yield* getCurrentUserId();
    const posts = yield* getUserPost(uid, [1, 1], true);
    return posts.slice(0, count);
  });
}

/** 向当前用户最新的一条贴子添加评论 */
function commentOnCurrentPost() {
  return E.gen(function* () {
    const posts = yield* getCurrentUserLatestPosts(1);
    const post = posts[0];
    if (!post) throw new Error("没有找到贴子");

    const result = yield* addPost({
      fname: post.forumName,
      fid: post.forumId,
      tid: Number(post.threadId),
      content: "产品来源于三国杀官旗店",
    });
    return result;
  });
}

async function main() {
  try {
    const result = await E.runPromise(commentOnCurrentPost());
    console.log("评论成功:", JSON.stringify(result, null, 2));
  } catch (error) {
    console.error("Error:", error);
  }
}

main();
