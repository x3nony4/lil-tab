# 代码质量与测试规范

## 运行环境

- Node.js 固定为 `26.15.1`。
- pnpm 固定为 `12.31.0`，由 Corepack 选择。
- `.npmrc` 开启 `save-exact=true`；直接依赖在 `package.json` 中保存精确版本。
- 只提交 `pnpm-lock.yaml`，CI 使用 `pnpm install --frozen-lockfile`。

依赖更新只通过独立 PR完成：

- Dependabot 每周为生产依赖、开发依赖和 GitHub Actions 创建分组 PR。
- 安全更新不受每周计划限制。
- 生产与安全依赖更新使用 `fix(deps)`；开发工具更新使用 `chore(deps-dev)` 或 `chore(deps)`；Actions 更新使用 `ci(deps)`。

## TypeScript

`tsconfig.json` 必须保留：

- `strict`
- `noUncheckedIndexedAccess`
- `exactOptionalPropertyTypes`

避免无必要的类型断言和 `any`。公共函数和跨模块数据边界必须有明确类型。

## ESLint 与格式

- 使用 ESLint 10 和 `@antfu/eslint-config` 10。
- ESLint 同时负责代码正确性、Vue/TypeScript 规则和格式。
- 不引入 Prettier；格式修复统一运行 `pnpm lint:fix`。
- 不引入 Stylelint。样式优先使用 Tailwind 与 CSS 自定义属性，复杂 CSS 通过 review 保证一致性。

## 测试

- 单元与组件测试：Vitest + Vue Test Utils + happy-dom。
- 端到端冒烟：Playwright 加载 `.output/chrome-mv3`，验证浏览器新标签页覆盖。
- 新行为先写失败测试；缺陷修复必须包含回归测试。
- 覆盖率通过 `pnpm test:coverage` 记录并上传 CI artifact；第一阶段不设置百分比硬阈值。
- 涉及存储、权限、迁移或跨浏览器行为时，测试必须显式覆盖失败路径和兼容边界。

## 提交前门禁

Lefthook 负责本地快速反馈：

- `pre-commit`：对暂存且受 ESLint 支持的文件运行 `eslint --fix`。
- `commit-msg`：运行 Commitlint。
- `pre-push`：运行类型检查和单元测试。

GitHub Actions 的 `Validate` 任务是最终门禁，必须运行：

1. `pnpm audit:prod`
2. `pnpm lint`
3. `pnpm typecheck`
4. `pnpm test:coverage`
5. `pnpm build`
6. `pnpm test:e2e`

不得用 `--no-verify` 或其他方式绕过门禁。

## 签名与决策记录

- 本地 SSH 提交签名按环境能力使用，但第一阶段不强制 GitHub Verified，也不强制发布标签签名。
- 影响架构、依赖、发布、安全或数据兼容性的长期决策，记录在 `docs/adr/`。
- ADR 使用递增四位编号和简短英文 slug，状态为 Proposed、Accepted 或 Superseded。
