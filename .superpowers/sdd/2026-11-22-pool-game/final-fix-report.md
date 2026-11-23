# Pool game final review fix report

日期：2026-11-23
分支：feature/pool-game

## 修改文件

- `public/index.html`
  - 桌球对局内难度面板补齐 1-5 五档按钮，保留 `data-lv` 绑定和中级默认高亮。
- `public/js/app.js`
  - 公共 `#btn-back` 增加桌球场景分支，调用 `PoolUI.leave()`，随后刷新大厅网络状态、战绩和模式标签。
  - 象棋原有返回大厅路径保持不变。
- `public/js/pool-ui.js`
  - `enter()` / `leave()` 管理公共返回大厅按钮可见性和桌球模式标签。
  - 使用 Pointer Events 与 pointer capture 统一实现瞄准、拉杆、出杆、自由球拖放；保留无 Pointer Events 浏览器的鼠标回退，避免现代浏览器 pointer+mouse 重复触发。
  - 击球点选择器增加 pointer capture，支持触摸拖动和鼠标。
  - `pointercancel` 会取消未完成拉杆并复位力度。
  - `aiTurn()` 在异步选杆前保存 `const owner = G`，await 后同时校验 `G === owner` 与 `owner.phase === 'ai-thinking'`。
  - 更新交互注释以反映 Pointer Events。
- `public/js/pool-ai.js`
  - `enumerate(state, rs, who, level)` 保持旧调用兼容，level 可选传入。
  - level >= 3 枚举高杆、低杆、左塞、右塞变体，候选总量仍受 `MAX_CANDS` 限制。
  - level >= 4 添加有界安全杆候选。
  - level >= 4/5 在评分中考虑下一杆可达性和对手可达机会；同步、异步选杆使用同一候选上限和评分逻辑。
  - 保留原五档执行误差常量与测试梯度。
- `public/css/style.css`
  - 对球桌画布和击球点画布设置 `touch-action: none`，避免浏览器手势抢占拖动。
- `test/test-pool-ai.js`
  - 增加中高级非零旋转候选测试。
  - 增加高级无清晰进球时安全候选测试。

## 设计决策

- 公共返回按钮由 `PoolUI.enter()` 显示，由 app.js 的公共按钮处理器路由到 `PoolUI.leave()`；`leave()` 继续负责取消渲染循环、AI 计时器和自由球状态，之后由 app.js 刷新大厅统计与网络状态。
- AI level 作为 `enumerate` 的第四个可选参数传递，不改变现有 `enumerate(state, rs, who)`、`chooseShot`、`chooseShotAsync` 的兼容调用形态。
- 高级候选先保留无旋转基准杆，再加入旋转变体，防止清晰进球被策略候选挤出 20 杆评分窗口。安全杆最多占一个候选位，因此同步和异步路径都保持固定上限。
- Pointer Events 是现代路径；鼠标兼容仅在没有 `window.PointerEvent` 时启用，避免兼容事件重复开火。
- 浏览器静态服务实际配置端口为 8080，未使用 8081；因此 8080 完成了 HTTP 验证，8081 连接失败记录为端口不适用。

## 验证结果

- `node --check public/js/pool-ai.js public/js/pool-ui.js public/js/app.js test/test-pool-ai.js`：通过。
- `git diff --check`：通过。
- `node test/test-pool-phys.js`：147 passed, 0 failed。
- `node test/test-pool-rules.js`：45 passed, 0 failed。
- `node test/test-pool-ai.js`：19 passed, 0 failed；异步散乱局面耗时约 33ms。
- `node test/test-stats-pool.js`：14 passed, 0 failed。
- `node test/test-rules.js`：26 passed, 0 failed。
- `node test/test-engine.js`：20 passed, 0 failed。
- `node test/test-server.js`：11 passed, 0 failed。
- 静态 HTTP：`http://127.0.0.1:8080/` 返回 HTTP 200；页面包含公共 `#btn-back`、`#scene-pool`，以及桌球 1-5 档按钮。8081 无监听。

## 关注事项

- 未执行浏览器自动化；按请求由控制器进行浏览器复测，重点检查触摸/指针拖动、桌球返回大厅、五档切换和 AI 高级策略的可见行为。
- 本轮没有处理最终 triage 明确允许延期的 README、象棋 PvP 原生确认、病理物理重叠、快照 potted 元数据、塞库边符号和 cue 动画等项目。
