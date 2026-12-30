# 版本、发布与 CHANGELOG 规范

## 版本规则

- 使用 SemVer：`MAJOR.MINOR.PATCH`。
- 开发从 `0.1.0` 开始；首次稳定版本使用 `1.0.0`。
- Git 标签格式为 `vMAJOR.MINOR.PATCH`。
- `package.json#version` 是版本号唯一来源。

版本升级规则：

| 变更 | `1.0.0` 前 | `1.0.0` 后 |
|---|---|---|
| 破坏性变更 | minor | major |
| `feat` | minor | minor |
| `ui` | patch | patch |
| `fix`、`perf`、`revert` | patch | patch |
| `docs`、`test`、`refactor`、`build`、`ci`、`chore`、`prototype` | 不单独发布 | 不单独发布 |

依赖安全修复使用 `fix(deps)` 并生成 patch；纯开发或工具链更新使用 `build(deps)` 或 `chore(deps)`，不生成发布。

`prototype` 只能用于未转正的临时分支，不能进入 `main`。原型转正后使用最终生产类型，由该最终类型决定版本与 Changelog。

## CHANGELOG

`CHANGELOG.md` 面向用户，正文使用中文。Release Please 按以下映射生成条目：

| 提交类型 | CHANGELOG 分类 |
|---|---|
| `feat` | 新增 |
| `fix` | 修复 |
| `ui` | 界面 |
| `perf` | 性能 |
| `revert` | 回滚 |
| 带 `!` 或 `BREAKING CHANGE` | 破坏性变更 |
| 其他类型 | 不展示 |

CHANGELOG 只通过 Release Please 的发布 PR 修改。手工提交不得直接改动版本号或 CHANGELOG 条目。

## 按需发布流程

1. 功能 PR 正常合入 `main`；CI 必须通过。
2. `.github/workflows/release-please.yml` 在 `main` 更新后运行。
3. Release Please 创建或更新一个发布 PR，统一修改：
   - `package.json`
   - `pnpm-lock.yaml`（如版本字段需要同步）
   - `CHANGELOG.md`
   - `.release-please-manifest.json`
4. 人类审查发布 PR 的版本级别和中文条目后合并。
5. Release Please 创建 `vX.Y.Z` 标签和 GitHub Release；不再有其他自动发布步骤。

## 浏览器商店发布

商店提交保持人工操作：

1. 确认发布 PR 已合并，并在 `main` 拉取最新代码。
2. 运行 `pnpm install --frozen-lockfile` 与 `pnpm validate`。
3. 检查构建后的 Manifest 版本、名称、权限和图标。
4. 分别执行 `pnpm build` 与 `pnpm zip`。
5. 在 Chrome 与 Edge 本地加载 `.output/chrome-mv3`，完成新标签页冒烟检查。
6. 将 `pnpm zip` 生成的压缩包上传到 Chrome Web Store 和 Edge Add-ons，填写与 CHANGELOG 一致的用户说明。
7. 优先使用分阶段发布；确认无严重问题后再扩大范围。

发布前必须再次确认没有新增未解释权限、分析遥测、远程代码或凭据。

## 回滚

- 普通代码回归：通过新的 revert PR 或 patch PR 修复，禁止改写 `main` 历史。
- 已发布版本：合并修复后发布新的 patch，不回写或删除旧标签。
- 商店版本：在商店后台暂停或回滚分发，并同步记录用户数据兼容风险。
- 涉及存储结构时，先提供向前迁移与回退策略，再允许发布。
