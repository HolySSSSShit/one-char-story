# 一字接龙

一个不用注册的多人文字接龙小游戏。每人每次写 1～10 个字，其他玩家通过 WebSocket 立即看到更新；一起凑满 500 字后自动开新篇。

使用 Node.js 22、SQLite 和原生 HTML/CSS/JavaScript，提供 Docker 部署，适合放在自己的服务器或魔搭创空间。

## 玩法与功能

- 默认每次提交 1～10 字，不能连续接自己的内容，默认提交间隔 3 秒。
- 500 字成篇后自动开始新故事；已完成的故事可以由一位玩家填写最多 20 字的标题，先提交成功者生效。
- 每满 50 字生成一个片段，可复制文字或保存带二维码的分享图；二维码使用当前访问站点的地址。
- 后端检查屏蔽词、字符和连续标点：句号、叹号最多连续 3 个，其他相同标点不能连续重复。
- 管理页 `/god` 支持追加内容、提前结束当前故事、配置提交字数上限与间隔、检查保存状态，以及向空站导入迁移文件。
- 提交重试不会重复追加；剧情已经变化时，先保留草稿，让玩家确认后再提交。

玩家身份由签名 Cookie 区分，不是实名或账号系统；更换浏览器、清除 Cookie 都可能获得新身份。屏蔽词检查不能替代人工管理。

## Docker Compose 部署

需要安装 Docker Engine 和 Docker Compose。以下命令在项目根目录执行。

### 1. 生成配置和密钥

```sh
docker run --rm --mount "type=bind,source=$PWD,target=/setup" --workdir /setup node:22-bookworm-slim node scripts/setup.mjs
```

命令会生成 `.env`、`secrets/admin_key` 和 `secrets/session_secret`。已经存在的文件不会被覆盖。上述写法也适用于 PowerShell。

- `secrets/admin_key` 是管理页密码，请自行查看、保管。
- `secrets/session_secret` 用于给浏览器身份 Cookie 签名，不要公开，重建容器时保持不变。

本仓库不包含任何部署密码、访问令牌、文章数据库或用户提交记录。

### 2. 设置访问地址

编辑 `.env` 中的 `PUBLIC_ORIGIN`：

```dotenv
PUBLIC_ORIGIN=http://localhost:7860
```

本机测试使用上面的地址。公开服务时，改为玩家实际打开的站点来源，例如 `https://story.example.com`；不要带路径或末尾斜杠。

Compose 默认只绑定本机 `127.0.0.1:7860`，适合在同一台机器上通过 Nginx/Caddy 等反向代理提供 HTTPS。代理需要转发 WebSocket Upgrade 请求，并允许长连接。

如果希望临时通过服务器 IP 直接访问，在 `.env` 中设置：

```dotenv
BIND_ADDRESS=0.0.0.0
PUBLIC_ORIGIN=http://服务器IP:7860
```

同时放行服务器的 7860 端口。正式公网服务建议使用 HTTPS。

### 3. 启动

```sh
docker compose up -d --build
docker compose logs -f app
```

打开配置的地址即可玩。管理页是该地址加 `/god`，使用第一步生成的管理员密码；写作页不提供管理入口链接。

默认从空白故事开始，不需要导入旧数据。只有准备迁移历史记录时才设置 `REQUIRE_IMPORT=true`。

### 4. 更新与备份

更新源码后执行：

```sh
docker compose up -d --build
```

Compose 将持久化快照存入命名卷 `story-snapshots`（实际卷名通常带项目名前缀）。更新时保留这个卷，并保留密钥文件。

- 普通 `docker compose down` 不删除命名卷。
- **`docker compose down -v` 会删除数据卷，不能用于日常更新。**
- 管理页可查看保存状态；部署后请实际写几条测试内容，重建容器后确认仍在。
- 独立备份持久化目录中的快照和提交清单；备份时建议先停写或停止容器。密钥单独保管。

## 管理页 `/god` 怎么用

打开 `你的站点地址/god`，例如本机部署是 `http://localhost:7860/god`。在顶部“控场密码”输入管理员密码；Compose 部署的密码在 `secrets/admin_key`，使用环境变量部署时对应 `ADMIN_KEY`。

这里没有单独的登录按钮。填好密码后，点击“检查保存状态”即可验证密码；保存配置、追加和导入等操作都会使用这个密码。页面不会持久保存密码，刷新或重新打开后可能需要重填。不要把管理密码发给玩家。

### 修改玩家每次允许写的最大字数

1. 找到“玩法配置”。
2. 修改“玩家每次最多写多少字（1～100）”，例如填 `5` 表示每次允许写 **1～5 字**，填 `10` 表示 **1～10 字**。
3. 如有需要，修改“同一玩家两次提交的最短间隔（0～60秒）”。
4. 点击“保存配置”，看到“配置已保存并推送，重启后也会保留。”即可。

配置会实时推送给在线玩家，重新部署后也会恢复，不需要改源码或重建镜像。汉字、字母、数字和标点都按一个 Unicode 码点计数；空格、换行和表情不接受。

这项配置调整的是**每次提交的上限**，每篇故事总上限仍为 **500 字**。若当前故事只剩 3 字，即使配置为 10，一次也只能写 1～3 字。把最短间隔设为 `0` 也不会取消“不能连续接自己的内容”规则。

### 查看故事与管理员续写

- “当前故事”显示当前标题、总字数与正文；点击“刷新当前状态”获取最新内容。
- 在“追加续写”填写内容，点击“追加到当前故事”并确认，会接在现有文字末尾。
- 管理员每次可追加 **1～100 字**，独立于玩家提交上限，不受玩家轮次与冷却时间限制；剩余字数、屏蔽词、字符和标点规则仍然检查。
- 追加不会替换或修改之前的内容，凑满 500 字同样会自动成篇并开启下一篇。

### 提前结束、检查保存与导入

- **提前收录并开新篇**：点击“归档当前故事，开启新篇”，确认后当前篇停止续写，原文保留在历史中。未满 500 字的归档故事不开放玩家题名。
- **检查保存状态**：显示篇数、字数、提交记录数、快照序号及可能的恢复警告。站点能写入后仍应实际测试重建容器后的恢复。
- **导入并持久保存**：仅在需要迁移旧数据时使用；从空白开始玩不需要导入。导入已有文章不会覆盖一个正在玩的站点，详细步骤见后面的迁移说明。

管理页没有编辑历史全文或清空数据库的功能。

## 不用 Compose

先按上文生成密钥，再构建镜像：

```sh
docker build -t one-char-story .
```

运行时需传入下表中的配置，将持久化卷挂到 `SNAPSHOT_DIR`，并提供两个 Secret。镜像默认监听 `0.0.0.0:7860`，健康检查地址为 `/healthz`。

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `PUBLIC_ORIGIN` | 玩家实际访问的站点来源，例如 `https://story.example.com`，必须与浏览器来源一致 |
| `PORT` | 容器内监听端口，默认 `7860`；Compose 内部固定为 `7860`，`.env` 的 `PORT` 只调整宿主机映射端口 |
| `DB_PATH` | 本地运行库路径，Docker 默认 `/tmp/one-char-game/game.sqlite` |
| `SNAPSHOT_DIR` | 持久化快照目录，默认 `/mnt/workspace/one-char-game`，必须挂持久化卷 |
| `REQUIRE_IMPORT` | `false` 表示从空站开始；`true` 时等待管理员导入，导入前不接受玩家写入。镜像默认 `true`，Compose 默认 `false` |
| `ADMIN_KEY` | 管理员密码，至少 12 字符；也可通过 `ADMIN_KEY_FILE` 指定 Secret 文件 |
| `SESSION_SECRET` | Cookie 签名密钥，至少 32 字符；也可通过 `SESSION_SECRET_FILE` 指定文件，必须与管理员密码不同 |
| `STUDIO_HOST` | 魔搭可选配置；未设置 `PUBLIC_ORIGIN` 时使用它构造 HTTPS 来源 |

环境变量中的密钥优先于对应的 `_FILE`。不要把真实密钥写进 Dockerfile、Compose 或 Git 仓库。

## 数据如何保存

运行时 SQLite 使用本地文件与 WAL，不直接运行在对象存储挂载盘上。每次修改后：

1. 通过 `VACUUM INTO` 生成一致的独立快照。
2. 将快照写入持久化目录，执行同步、SHA-256 读回校验，再写入不可变的提交清单。
3. 保存确认后才向玩家返回成功，并广播新状态；失败返回 503，原提交可以安全重试。
4. 保留最近三份有效快照。启动时恢复最新有效提交，忽略没有提交清单的孤立快照。

最新快照损坏时会回退并在管理页提示；已有提交全部损坏时拒绝启动，避免静默新建空库。持久化卷整体被删除或丢失仍会造成数据丢失，需要独立备份。

**只支持单实例。不要让多个容器共同写同一持久化目录，也不要把多个独立副本当成同一个故事服务。**

## 魔搭创空间部署

1. 创建创空间，上传本项目根目录中的文件与文件夹，保证 `Dockerfile` 位于仓库根目录。
2. 在“部署设置”中选择 **Docker**，监听端口 `7860`，选择适合的 CPU 资源。
3. 设置 `PUBLIC_ORIGIN` 为应用独立网址，例如 `https://你的空间.ms.show`。
4. 设置 `DB_PATH=/tmp/one-char-game/game.sqlite`、`SNAPSHOT_DIR=/mnt/workspace/one-char-game`、`REQUIRE_IMPORT=false`。
5. 将 `ADMIN_KEY` 和 `SESSION_SECRET` 放入平台的**密文变量**，保留 OAuth 关闭，以便玩家免登录访问。
6. 部署后检查构建与运行日志，测试双浏览器实时同步，以及重新部署后的数据恢复。

应用允许 `https://modelscope.cn` 和 `https://www.modelscope.cn` 嵌入页面，也可以直接用应用独立网址访问。第三方 Cookie 限制可能影响内嵌页面中的玩家身份，遇到问题优先打开独立网址。

平台的资源、持久盘和访问规则以实际控制台为准；确认持久目录有效后再用于正式数据。

## 导入已有数据（可选）

从 Cloudflare D1 导出的可信 SQL 可以转换为迁移文件：

```sh
npm ci
npm run convert -- old-backup.sql migration.sqlite
```

转换目标必须是新文件。设置 `REQUIRE_IMPORT=true` 后，在 `/god` 上传 `.sqlite` 导入文件，不要把它上传到源码仓库。

导入会校验完整性、外键、字数、提交位置及全文拼接，保留故事与每条提交。已有内容的站点会拒绝覆盖；重传同一份已导入文件不会重复导入。正式迁移前应暂停旧站写入，再导出最终数据，避免遗漏新回复。

## 本地开发与验证

需要 Node.js **22.16+ 的 22.x 版本**，使用内置 `node:sqlite`。

```sh
npm ci
npm run setup
npm test
npm start
```

默认打开 `http://localhost:7860`。`node:sqlite` 的 ExperimentalWarning 是 Node 的提示，不等于启动失败。

测试覆盖真实 HTTP/WebSocket、并发提交、500 字续篇、题名、输入规则、配置、持久化故障与重试、损坏快照恢复、空站导入，以及魔搭内嵌响应头。私有数据测试需额外提供 `MIGRATION_TEST_FILE`，普通运行会跳过该项；仓库没有附带真实数据。

## 项目结构

```text
public/           玩家页、管理页、分享图和二维码
src/server.js     Node HTTP/WebSocket 服务
src/game-service.js  接龙、题名、配置等业务逻辑
src/persistence.js   快照写入、校验和恢复
src/import-data.js   迁移数据校验与导入
migrations/       SQLite 表结构和升级脚本
scripts/          本地初始化与 D1 数据转换
test/             自动验证
Dockerfile        容器镜像
compose.yaml      单实例部署与持久化卷
```

二维码第三方代码的声明见 `public/qr-code-licenses.txt`。
