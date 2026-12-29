# 新成员加入与开发指南（CONTRIBUTING）

> 欢迎加入！本指南说明如何获得权限、把项目拉到本地、按团队规范开始开发。
> 协作规则全文见根目录 [ITERATION_BUS.md](./ITERATION_BUS.md)，本指南只讲操作。

---

## 一、获得仓库权限

| 你想做什么 | 需要的权限 | 如何获得 |
| --- | --- | --- |
| 浏览 / 拉取代码 | 无需权限 | 仓库是 Public，任何人可直接 clone |
| 推送代码 / 修改 | 协作者（Collaborator） | 把 GitHub 用户名发给维护者，由维护者邀请；或在仓库页 Settings → Collaborators 申请。**接受邀请邮件/通知后生效** |

## 二、首次拉取项目到本地

### 2.1 前置准备
1. 注册 GitHub 账号，并把用户名告知维护者以获得邀请
2. 安装 Git：<https://git-scm.com/downloads>（Windows 安装时一路默认即可）
3. 运行时依赖：**Node.js ≥ 20**（推荐 22 LTS，<https://nodejs.org/>）；克隆后执行 `npm install`
4. 桌面壳（Tauri 2）接入后将在此补充 Rust 工具链要求

### 2.2 配置 SSH 密钥（推荐，一次配好长期使用）
```bash
# 1. 生成密钥（邮箱换成你的 GitHub 邮箱）
ssh-keygen -t ed25519 -C "your_email@example.com"

# 2. 查看公钥内容并复制
cat ~/.ssh/id_ed25519.pub
```
3. 打开 <https://github.com/settings/ssh/new>，把公钥整行粘贴进去，点 **Add SSH key**
4. 验证：
```bash
ssh -T git@github.com
# 看到 "Hi <你的用户名>! You've successfully authenticated..." 即成功
```

> **网络提示**：如果所在网络访问 `github.com` 的 HTTPS 不稳定或被阻断（推送报 `Empty reply from server` / 连接重置），让 SSH 走 443 端口。编辑 `~/.ssh/config`（没有就新建），加入：
> ```
> Host github.com
>   HostName ssh.github.com
>   Port 443
>   User git
> ```

### 2.3 克隆仓库
```bash
# SSH 方式（推荐）
git clone git@github.com:tonyao-only/mopu-score-editor.git
cd mopu-score-editor

# 或 HTTPS 方式（网络允许时）
git clone https://github.com/tonyao-only/mopu-score-editor.git
```

### 2.4 配置提交身份（仅本仓库）
```bash
git config user.name  "<你的名字或GitHub用户名>"
git config user.email "<GitHub邮箱>"
```

## 三、日常开发流程

1. **先登记，再动手**：在 `ITERATION_BUS.md` 的「总线记录」表追加一行，状态 `planning`，写清任务、计划改动、预计对外接口
2. **拉最新集成分支并建个人分支**：
   ```bash
   git switch main && git pull
   git switch dev && git pull          # 若 dev 落后
   git switch -c feature/<模块>-<功能名>
   ```
3. **开发与提交**：提交信息格式 `<模块>: <一句话说明>`，小步多次提交
4. **合并前自检**：构建通过 + 手动冒烟（应用可启动、核心流程可用）
5. **提交 Pull Request**：个人分支 → `dev`（集成员互验）；`dev` → `main`（维护者审）
6. **完成收尾**：PR 合入后，把总线记录状态改为 `done`，补填实际对外接口与交接事项

## 四、总线登记示例

| ID | 日期 | 成员 | 状态 | 任务 | 计划改动 | 对外接口 | 交接 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| IB-20261228-001 | 2026-12-28 | tonyao-only | done | 新建新人加入与开发指南 | `CONTRIBUTING.md` | 无代码接口 | 新成员按本指南操作；技术栈依赖确定后补充 2.1 节 |
| IB-20261228-002 | 2026-12-28 | 张三 | planning | 实现主页布局 | `src/views/Home.vue`、`src/router/index.ts` | 新增路由 `/home`；`App.vue` 注册入口 | 需要全局样式变量，等骨架提交 |

## 五、常见问题

| 问题 | 处理 |
| --- | --- |
| 推送报 `Permission denied (publickey)` | SSH 公钥未添加或未生效：重看 2.2 节，确认公钥已加到 GitHub，重跑 `ssh -T git@github.com` |
| 推送/克隆报连接重置、`Empty reply` | 网络对 HTTPS 阻断，按 2.2 节网络提示改走 SSH over 443 |
| `push` 被拒 `non-fast-forward` | 先 `git pull --rebase` 处理差异再推；禁止 `--force` 推公共分支 |
| 改了别人负责的文件 | 回看总线记录中该文件归属，联系对应成员协商，并在总线补一条登记 |
| 拉取后构建失败 | 先确认分支是否为最新 dev；仍失败在总线表 @ 最后提交的成员 |

---
*维护者：tonyao-only · 有任何协作问题优先在总线记录表中留言 @ 对应成员*
