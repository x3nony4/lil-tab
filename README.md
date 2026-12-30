# 微页 - LilTab

![微页 - LilTab 预览](docs/assets/lil-tab-preview.png)

微页 - LilTab 是一个本地优先的浏览器新标签页扩展，首发支持 Chrome 与 Edge。当前仓库提供最小可用页面和完整的工程治理基线，尚未加入书签、搜索或第三方服务等业务功能。

## 技术栈

- WXT + Vue 3 + TypeScript
- Tailwind CSS 4 与 CSS 自定义属性设计令牌
- Vitest、Vue Test Utils、Playwright
- ESLint 与 `@antfu/eslint-config`
- Release Please、Dependabot、GitHub Actions

## 环境要求

- Node.js `26.15.1`，由 `.node-version` 固定
- pnpm `12.31.0`，由 `package.json#packageManager` 固定

在全新机器上可使用 fnm、Corepack 与 pnpm：

```powershell
fnm install
fnm use
npm install -g corepack@0.35.0
corepack enable pnpm
pnpm install
```

## 常用命令

| 命令 | 用途 |
|---|---|
| `pnpm audit:prod` | 审计会进入运行时的生产依赖 |
| `pnpm dev` | 启动 WXT 开发服务器 |
| `pnpm build` | 构建 Chromium Manifest V3 扩展 |
| `pnpm zip` | 构建并生成可提交的压缩包 |
| `pnpm lint` | 运行 ESLint 并检查格式 |
| `pnpm lint:fix` | 自动修复 ESLint 与格式问题 |
| `pnpm typecheck` | 运行 Vue/TypeScript 类型检查 |
| `pnpm test` | 运行 Vitest 单元与组件测试 |
| `pnpm test:coverage` | 运行测试并生成覆盖率报告 |
| `pnpm test:e2e` | 对已构建扩展运行 Playwright 冒烟测试 |
| `pnpm validate` | 依次执行主要本地质量门禁 |

## 工程规范

- [贡献流程](CONTRIBUTING.md)
- [Git、提交与 PR](docs/standards/git.md)
- [版本、发布与 CHANGELOG](docs/standards/release.md)
- [代码质量与测试](docs/standards/quality.md)
- [安全与隐私](docs/standards/security.md)
- [工程规范与技术基线](docs/adr/0001-engineering-baseline.md)
- [项目正式名称](docs/adr/0002-project-name.md)

## 许可证

本项目采用 [Apache License 2.0](LICENSE)。
