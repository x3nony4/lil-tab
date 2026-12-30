# Git、提交与 PR 规范

## 分支模型

- `main` 始终保持可发布。
- 所有改动通过短生命周期分支和 PR 合入。
- 使用 squash merge，保持线性历史；合并后删除来源分支。
- 禁止直接推送、强推或删除 `main`。

分支命名格式：

```text
<type>/<可选 issue 号>-<英文 kebab-case 摘要>
```

示例：`feat/42-bookmark-filter`、`fix/storage-migration`。

`type` 只能使用本文定义的类型。摘要使用 ASCII 小写字母、数字和连字符。

## Conventional Commits

格式：

```text
<type>(<可选 scope>)!: <中文摘要>
```

允许的类型：

| 类型 | 用途 |
|---|---|
| `feat` | 面向用户的新能力 |
| `fix` | 修复缺陷或安全问题 |
| `perf` | 不改变行为的性能改进 |
| `refactor` | 不改变外部行为的内部重构 |
| `docs` | 仅文档变化 |
| `test` | 仅测试变化 |
| `build` | 构建系统或依赖变化 |
| `ci` | GitHub Actions 或自动化变化 |
| `chore` | 其他不改变产品行为的维护 |
| `revert` | 回滚已有提交 |

不单独使用 `style` 类型；纯格式变化由 ESLint 自动处理，独立调整归入 `chore`。

约束：

- `scope` 可选，使用小写英文 kebab-case。
- 摘要使用中文，不加结尾句号。
- 整个标题最多 100 个字符。
- 正文说明“为什么”和关键取舍，不逐行复述 diff。
- 破坏性变更在类型后加 `!`，并在 footer 写 `BREAKING CHANGE: 中文说明`。
- 关闭 Issue 使用 `Closes #<编号>`。

示例：

```text
feat(bookmarks): 支持按文件夹筛选书签

按文件夹筛选可以缩短查找长列表的时间。

Closes #42
```

## PR 规则

- PR 标题必须符合 Conventional Commits；squash merge 后它将成为 `main` 的最终提交标题。
- PR 正文必须包含目标、主要变更、验证证据、风险与回滚。
- 界面变化必须提供修改后的截图。
- `feat`、`fix`、`perf`、`refactor` 原则上必须关联 Issue；`docs`、`test`、`ci`、`chore` 不强制。
- CI 全部通过且人类完成审查后才能合并。

## Agent 权限

Agent 可以：

- 创建和切换非 `main` 分支
- 编辑文件、运行检查和生成构建产物
- 创建符合规范的提交
- 推送功能分支、创建或更新 PR、修复 CI

Agent 不可以：

- 直接推送或强推 `main`
- 合并 PR
- 创建、删除或移动发布标签
- 创建或发布 GitHub Release
- 发布到 Chrome Web Store、Edge Add-ons 或其他商店
- 修改仓库密钥、权限、保护规则或组织设置

## 仓库保护

首次基线 PR 合并后，在 GitHub 为 `main` 配置：

- 必须通过 PR 修改
- 必须通过 CI 检查
- 要求线性历史
- 禁止强推和删除
- 合并后自动删除来源分支

当前仓库只有一个主要 GitHub 身份，因此不强制“另一账号批准”。人类审查与合并是流程边界，规则和 CI 是自动化边界。
