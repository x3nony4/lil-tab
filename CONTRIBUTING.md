# 贡献指南

本项目由人类定义需求、审查和合并，由 AI Agent 与人类共同实现。所有变更都通过同一套 Issue、分支、提交、测试和发布规则。

## 开始之前

1. 阅读与改动相关的 `docs/standards/*.md`。
2. 行为变化先创建或关联 GitHub Issue；Issue 使用仓库中的表单模板。
3. 从最新 `main` 创建短生命周期分支。

## 开发流程

1. 按 `docs/standards/git.md` 命名分支并使用 Conventional Commits。
2. 保持提交小而聚焦，不把重构、功能与无关格式变化混在一起。
3. 新行为先写失败测试，再写最小实现使其通过。
4. 提交 PR 前运行：

   ```powershell
   pnpm validate
   ```

5. 创建 PR，填写目标、主要变更、验证证据、风险与回滚；界面变化附截图。
6. CI 全部通过后由人类审查并 squash merge。Agent 不得自行合并。

## Agent 边界

Agent 可以创建分支、编辑文件、运行命令、提交、推送功能分支、创建或更新 PR，以及修复 CI。

Agent 不得直接推送 `main`、合并 PR、创建或删除发布标签、发布 GitHub Release、提交浏览器商店、修改仓库密钥或保护规则。遇到需要凭据、权限扩大或不可逆操作时，Agent 必须停下来交由人类执行。

## 发布

版本与 `CHANGELOG.md` 只通过 Release Please 的发布 PR 修改。具体流程、商店发布检查与回滚方式见 `docs/standards/release.md`。
