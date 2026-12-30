# ADR-0001：工程规范与技术基线

- 状态：Accepted
- 日期：2026-12-30

## 背景

项目由人类负责需求、审查和合并，主要实现与测试工作由 AI Agent 协作完成。仓库需要一套可机器执行、可审查且能支持持续发布的工程基线。

## 决策

- 产品：本地优先的 Chrome/Edge 新标签页扩展。
- 核心栈：WXT 0.21、Vue 3、TypeScript、Vite、Tailwind CSS 4。
- 国际化：中文优先，从第一天使用消息键，仅提供 `zh-CN`。
- 运行环境：Node `26.15.1`、pnpm `12.31.0`、Corepack、精确直接依赖。
- 质量：TypeScript 严格模式、ESLint 与 `@antfu/eslint-config`、Vitest、Vue Test Utils、Playwright、GitHub Actions。
- Git：trunk-based、短生命周期分支、Conventional Commits、PR 与 squash merge。
- 发布：SemVer、Release Please、中文 CHANGELOG、人工商店发布。
- 依赖：Dependabot 每周分组更新。
- 许可证：Apache-2.0。

## 后果

- Agent 获得确定、快速、可重复的本地与 CI 反馈。
- 人类审查聚焦需求、架构、交互与风险，而不是格式和基础回归。
- 发布历史、版本与用户可见变化具有稳定追踪关系。
- 代价是需要维护精确依赖与发布自动化配置，并定期审查自动更新 PR。

## 备选方案

- Plasmo：React 优先，但当前 npm 发布节奏落后于 WXT。
- CRXJS：更接近裸 Vite，需要自行维护更多扩展构建约定。
- Prettier + ESLint：需要协调两套格式规则；`@antfu/eslint-config` 可统一完成。
- 全自动每次合并发布：不符合人工把关和按需发布要求。
- Changesets：更适合需要人工逐条编写变更摘要的多包仓库；本项目已有 Conventional Commits，Release Please 更直接。
