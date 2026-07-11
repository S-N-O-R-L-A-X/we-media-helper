import * as E from "effect/Effect";
import {
  TiebaClient,
  initClient,
  getThreads,
  getPosts,
} from "tieba.js";

// 1) 初始化客户端（必须）
initClient(
  new TiebaClient({
    bduss: process.env.BDUSS ?? ""
  })
);

async function main() {
  try {
    // 2) 获取贴吧帖子列表
    console.log("Fetching threads...");
    const threadsResult = await E.runPromise(
      getThreads({
        fname: "v吧",
        page: 1,
        rn: 30,
        sort: 1
      })
    );

    console.log("Threads result:", JSON.stringify(threadsResult, null, 2));

    
  } catch (error) {
    console.error("Error:", error);
  }
}

main();
