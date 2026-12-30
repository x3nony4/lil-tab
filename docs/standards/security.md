# 安全与隐私规范

新标签页可能接触书签、历史记录、标签页和浏览行为等高敏感数据。默认原则是本地优先和最小权限。

## 产品底线

- 默认不引入分析、遥测、广告或远程用户追踪。
- 不执行远程托管代码，不下载并执行动态脚本，不规避商店审核。
- 只申请当前功能实际需要的最小扩展权限。
- 新增或扩大权限必须在 PR、CHANGELOG 和商店说明中明确说明用途。
- 网络访问必须由具体功能证明必要，并限定到最少域名。

## 数据与隐私

- 用户数据默认只保存在本地浏览器存储中。
- 使用 `storage.sync` 或其他同步能力前必须记录数据范围、冲突策略和删除方式。
- 日志、错误报告和测试夹具不得包含真实书签、历史记录、令牌或个人信息。
- 数据结构变化必须考虑迁移、版本检测和回滚风险。

## 凭据与发布

- 密钥、令牌、商店凭据和签名材料不得进入仓库、Issue、PR、构建产物或客户端代码。
- CI 默认使用最小 `GITHUB_TOKEN` 权限；只有 Release Please 工作流可写 `contents` 与 `pull-requests`。
- 工作流中的第三方 Action 必须固定到受信任主版本并接受 Dependabot 更新。
- 浏览器商店发布由人类完成；Agent 不接触商店账号和凭据。

## 依赖与漏洞

- 所有直接依赖精确锁定，并由 `pnpm-lock.yaml` 固定传递依赖。
- Dependabot 负责依赖和 Actions 更新；安全更新优先处理。
- 运行时代码不得包含已知高危漏洞；无法立即升级时，PR 必须记录影响、缓解措施和后续 Issue。
- 安全修复使用 `fix(scope)` 提交并进入 CHANGELOG。
- CI 必须保持 `pnpm audit:prod` 无高危或严重漏洞。

## 开发工具兼容补丁

截至 2026-12-30，`cheerio@1.2.0` 与 `htmlparser2@10.1.0` 仍声明 `domutils@^3`，而安全修复从 `domutils@4.1.0` 开始。受影响的路径仅来自 `web-ext → addons-linter → cheerio` 与 `wxt → linkedom → htmlparser2`，用于本地开发、检查和浏览器启动，不会进入 `.output/chrome-mv3` 扩展产物。

仓库通过以下方式移除已知漏洞：

- `pnpm-workspace.yaml` 将受影响的 `domutils` 统一 override 到 `4.1.0`。
- `patches/domutils@4.1.0.patch` 补回 `css-select@5.2.2` 所需的 `isTag` 兼容导出。

处理要求：

- `pnpm audit:prod` 和完整 `pnpm audit` 必须保持无已知漏洞。
- 不得把开发工具链或其补丁打入扩展客户端产物。
- 每次 Dependabot 或 WXT/web-ext 升级后重新运行完整审计和 `web-ext lint`。
- 上游依赖范围兼容 `domutils >=4.1.0` 后，立即移除 override 和兼容补丁。

## Agent 边界

Agent 不得读取或输出秘密、修改仓库安全设置、绕过分支保护、扩大扩展权限，或在未说明理由的情况下新增远程服务与分析 SDK。发现疑似漏洞时，停止公开细节并交由人类处理。
