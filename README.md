# 书页工坊 · Book2View

把电子书拆成一张张图片，方便在阅读器、相册、网盘、电子墨水屏或任何只认图片的设备上翻阅。

这是一个原生 **飞牛 fnOS** 应用（`.fpk`），不是普通的网页服务：UI 通过飞牛应用网关打开，文件读写走飞牛的用户授权与 ACL，输出默认保存在原书所在目录（不可写时回退到应用共享目录）。

- 支持 **PDF、EPUB、MOBI、AZW、AZW3、FB2、CBZ、CBR、TXT**
- 输出 **逐页图片文件夹** 或 **ZIP 压缩包**（二选一）
- 扫描文件夹第一层，自动识别书籍并批量转换
- 图片格式支持 **JPEG / PNG / WebP**；宽度可选原始尺寸，不强制缩放
- 手机 / 平板 / 桌面自适应，支持深色模式
- 任务队列、实时进度、取消、历史记录、应用内翻页预览
- 可选灰度、输出宽度、页码范围、PDF 密码
- 所有转换在本机完成，不上传云端

> 当前版本：1.1.1 · 许可证：AGPL-3.0-only（见 [LICENSE](LICENSE)）

---

## 安装

### 从安装包安装

1. 取得 `dist/book2view.fpk`。
2. 打开飞牛 **应用中心 → 手动安装**，选择该文件。
3. 安装时会自动安装并检查 `nodejs_v22` 运行时。
4. 安装完成后从桌面或应用中心打开「书页工坊」。

首次打开时，应用会请求文件访问授权。**选择书籍**和**选择输出文件夹**都必须通过飞牛的文件选择器完成；应用只访问你明确选择的路径。

### 从源码打包

准备：

- Node.js 22+
- npm
- Python 3 + Pillow（仅重新生成图标时需要）
- `fnpack` 1.3.4（[官方下载](https://developer.fnnas.com/docs/cli/fnpack/)），放到 `.tools/fnpack`（Windows 为 `.tools/fnpack.exe`），或设置 `FN_PACK` 环境变量

```powershell
npm install
npm --prefix server install
npm --prefix frontend install
npm run fpk
```

产物在 `dist/book2view.fpk`。默认使用 `--nosign` 生成便于本地安装的未签名包；如需上架应用中心，请先配置开发者证书，再用 `FN_PACK_SIGN=1` 打包。

```powershell
$env:FN_PACK_SIGN="1"; npm run fpk
```

---

## 使用

1. **选择书籍**：点「选择文件」从飞牛存储中挑选，或直接把书拖进上传区。上传方式适合手机浏览器不方便调用文件选择器的场景。
2. **批量转换**：点「扫描文件夹批量转换」，选择一个文件夹，应用会读取第一层并自动识别书籍，勾选后一次创建多个任务。
3. **设置输出**：
   - **输出宽度**：原始（默认，不缩放，按源页面尺寸）、1080（手机/省空间）、1240（标准）、1654（高清）、2480（极清）。高度按原书比例自动计算。
   - **图片格式**：JPEG（体积小）、PNG（无损，体积大）或 WebP（体积更小，兼容主流阅读器）。
   - **质量**：50–100，仅 JPEG / WebP 有效。
   - **灰度**：适合电子墨水屏，文件更小。
   - **页码范围**：留空为全书；支持 `1-20`、`1,3,5`、`40-`、`1-10,15,20-` 等写法，页码从 1 开始。
   - **导出形式**：图片文件夹或 ZIP 压缩包，二选一。图片文件夹可在应用内预览；ZIP 便于下载或传输。
   - **输出位置**：原书目录（默认）、应用库或自定义目录。
4. **开始转换**，在任务列表中查看实时进度。完成后可以：
   - 在应用内翻页预览（需要图片文件夹）
   - 下载 ZIP
   - 在飞牛文件管理器中打开输出目录

### 输出位置

- **原书目录（默认）**：输出到书籍所在目录；如果该目录不可写，自动改用应用共享目录。
- **应用共享目录**：`<应用共享目录>/outputs/<书名>/`
  - 文件夹内是 `page-00000001.jpg`、`page-00000002.jpg` … 以及 `book2view.json` 元数据
  - ZIP 为 `<书名>.zip`，与图片文件夹使用同一个基础名称
- **自定义目录**：通过文件选择器授权后写入，应用只保留该目录的访问授权，不会扫描其他目录
- 重名时自动追加 `-2`、`-3` 等序号，不会覆盖已有文件

任务按飞牛用户隔离：每个用户只能看到、删除自己的任务和输出。

---

## 格式说明与限制

| 格式 | 说明 |
| --- | --- |
| PDF | 固定版式，逐页渲染。支持打开密码。 |
| EPUB | 可重排版，按 600×900pt / 17pt 字号重新排版后渲染。 |
| MOBI | 可重排版；优先使用 MuPDF 的 MOBI 支持。 |
| AZW / AZW3 | KF8 解析后重建为临时 EPUB 再渲染；不支持 DRM。 |
| FB2 | 可重排版。 |
| CBZ | 漫画压缩包，按图片页顺序渲染。 |
| CBR | 先解压为临时 CBZ 再渲染；不支持加密 RAR。 |
| TXT | 自动识别 UTF-8/UTF-16/GB18030 等编码，按章节切分后重排。 |

已知限制：

- **不支持 DRM**（Kindle、Adobe DRM 等加密书籍无法转换）。
- 单个文件默认上限 **512 MB**，单次最多 **4000 页**，可在服务端通过环境变量调整。
- 转换在 CPU 上完成，页数多或宽度大时会占用较长时间；默认一次只跑一个任务，避免把小主机压垮。
- CBR 依赖 `node-unrar-js`；极少数使用特殊压缩方法的 RAR 可能无法解压。
- 固定版式 PDF 的清晰度取决于源文件，放大宽度不会凭空增加细节。
- 应用内预览只对「图片文件夹」任务可用；选择 ZIP 时请下载后查看。
- WebP 编码使用 WASM 实现，不依赖系统库；极少数老旧阅读器可能不支持 WebP。

---

## 版本更新

### 1.1.1

- 默认按原始分辨率导出，不再默认缩放到 1240px。
- 默认输出到原书所在目录；旧版本保存的默认选项会自动迁移一次。
- 批量转换合并到底部「开始转换」按钮，不再单独显示批量按钮。

### 1.1.0

- 新增 WebP 输出格式。
- 新增原始尺寸输出，不再强制缩放。
- 新增文件夹一层扫描与批量转换。
- 输出目录默认为书籍所在目录，不可写时回退应用库。
- 图片文件夹与 ZIP 改为二选一，不再同时生成。
- 输出名称不再带随机 ID，重名时追加 `-2`、`-3`。
- 页码改为 8 位，从 `00000001` 开始。
- 应用描述页按版本从新到旧展示更新说明。

### 1.0.0

- 首个版本：PDF/EPUB/MOBI/AZW3/FB2/CBZ/CBR/TXT 转图片，支持文件夹与 ZIP。

---

## 开发

```powershell
npm install
npm --prefix server install
npm --prefix frontend install
npm run dev
```

- 前端：<http://localhost:5173>
- 后端：<http://127.0.0.1:8787>
- Vite 会把 `/api` 代理到后端；开发模式下无法调用飞牛文件选择器，请使用上传方式测试。

常用命令：

```powershell
npm test
```

```powershell
npm run build
```

```powershell
npm run fpk
```

### 目录结构

```
manifest                 fnOS 应用清单
config/                  权限与资源声明（api-scope、共享目录）
cmd/                     飞牛生命周期脚本：main/install/upgrade/uninstall/...
wizard/                  安装、配置、卸载向导文案
ICON.PNG, ICON_256.PNG   应用图标
frontend/                Vue 3 + TypeScript + Vite
  public/config          飞牛网关入口配置
  src/                   界面、API 客户端、飞牛 SDK 封装
server/                  Fastify 5 + TypeScript
  src/conversion/        MuPDF 渲染、AZW3/CBR/TXT 预处理、worker
  src/jobs/              持久化任务队列、上传、清理
  src/fnos/              飞牛 Open API 客户端（Unix socket）
  src/http/              路由、身份、静态资源、安全头
shared/                  前后端共享类型
scripts/                 图标生成、fpk 打包
```

### 运行时与网关

- 生产环境只监听 `${TRIM_APPDEST}/app.sock`，不开放 TCP 端口。
- 飞牛网关把 `/app/book2view/*` 转发给该 socket，并注入 `X-Trim-Userid`、`X-Trim-Username`、`X-Trim-Isadmin`。
- 服务端同时兼容「网关保留前缀」和「网关剥离前缀」两种转发方式；直接 TCP 请求在身份层会被拒绝。
- 文件 ACL 通过 `trim.file.checkUserACL` 校验；路径显示通过 `trim.file.convertPath` 转为用户可读的语义路径。
- 任务数据存放在 `${TRIM_PKGVAR}`，输出默认在原书目录，目录不可写时回退到应用共享目录的 `outputs/`。

更多飞牛开发资料：<https://developer.fnnas.com/>

---

## 测试

```powershell
npm test
```

- 后端：45 个测试，覆盖页码解析、格式探测、路径安全、转换引擎（PDF/EPUB/MOBI/AZW3/CBZ/FB2/TXT/WebP、原始尺寸、文件夹与 ZIP）和 API。
- 前端：15 个测试，覆盖格式化、页码计算、新建任务、文件夹批量扫描和选项默认值迁移。

测试夹具中的 `frankenstein.epub` / `frankenstein.mobi` 来自 Project Gutenberg（公版），`pride-and-prejudice.azw3` 来自 Standard Ebooks（公版）；其余 PDF/CBZ/FB2/TXT/加密 PDF 为测试生成的小样本。详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

## 安全与隐私

- 转换完全本地进行，不向任何外部服务发送书籍内容。
- 应用只监听本机 Unix socket，身份由飞牛网关注入；不信任客户端自报的用户 ID。
- 输入路径会做规范化、真实路径解析、存储卷范围检查和 ACL 校验，拒绝路径穿越与符号链接逃逸。
- 输出目录必须由用户通过飞牛文件选择器授权，且应用对目录有写权限。
- 上传文件有大小、数量、类型限制；压缩包解压有页数和大小约束。
- 日志会隐藏 API Token、密码和身份请求头。

发现安全问题请勿公开提交细节，先通过仓库维护者联系。

---

## 许可证

本项目以 **AGPL-3.0-only** 发布，因为核心渲染依赖 MuPDF（AGPL-3.0-or-later）。如果你要在网络服务中分发修改版本，需要遵守 AGPL 的源码开放要求。商业闭源使用请联系 Artifex 获取 MuPDF 商业许可。

第三方组件与测试素材的许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
