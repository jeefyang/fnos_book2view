# 第三方组件与素材说明

书页工坊（Book2View）以 AGPL-3.0-only 发布。下列组件随应用一起分发，其版权与许可归各自作者所有。

## 运行时依赖

| 组件 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| [MuPDF / mupdf.js](https://github.com/ArtifexSoftware/mupdf.js) | 1.28.6 | AGPL-3.0-or-later | PDF、EPUB、MOBI、FB2、CBZ 解析与页面渲染 |
| [@lingo-reader/mobi-parser](https://github.com/lingo-reader/mobi-parser) | — | MIT | AZW3 / KF8 解析 |
| [node-unrar-js](https://github.com/YuJianrong/node-unrar-js) | — | MIT（内含 UnRAR 代码，受 unRAR 许可约束） | CBR 解压 |
| [Fastify](https://fastify.dev/) | 5.x | MIT | HTTP 服务 |
| [@fastify/static](https://github.com/fastify/fastify-static) | — | MIT | 静态 UI 与文件服务 |
| [@fastify/multipart](https://github.com/fastify/fastify-multipart) | — | MIT | 上传 |
| [Zod](https://zod.dev/) | — | MIT | 请求校验 |
| [yauzl](https://github.com/thejoshwolfe/yauzl) / [yazl](https://github.com/thejoshwolfe/yazl) | — | MIT | CBZ 读取与 ZIP 生成 |
| [@jsquash/webp](https://github.com/jamsinclair/jSquash) | 1.5.0 | Apache-2.0（内含 libwebp，BSD-3-Clause） | WebP 编码 |
| [wasm-feature-detect](https://github.com/GoogleChromeLabs/wasm-feature-detect) | 1.10.1 | Apache-2.0 | 选择 WebP WASM 的 SIMD 版本 |
| [iconv-lite](https://github.com/ashtuchkin/iconv-lite) | — | MIT | TXT 编码识别与转换 |

MuPDF 采用 AGPL-3.0-or-later。分发本应用的二进制包时，必须同时提供对应源代码（本仓库），并遵守 AGPL 的其余条款。若需在闭源商业产品中使用 MuPDF，请向 [Artifex Software](https://artifex.com/licensing/) 获取商业许可。

`node-unrar-js` 内含 Alexander Roshal 的 UnRAR 源码，适用 unRAR 许可：允许自由使用与分发，但不得用其开发 RAR 压缩算法。应用只使用解压功能。

## 前端依赖

| 组件 | 许可证 |
| --- | --- |
| [Vue 3](https://vuejs.org/) | MIT |
| [Vite](https://vite.dev/) | MIT |
| [lucide-vue-next](https://lucide.dev/) | ISC |
| [@trimjs/web-app](https://developer.fnnas.com/) | 飞牛官方 SDK，随飞牛应用生态使用 |

界面使用系统字体，不加载外部字体或第三方脚本。

## 测试素材

| 文件 | 来源 | 说明 |
| --- | --- | --- |
| `server/test/fixtures/frankenstein.epub` | [Project Gutenberg #84](https://www.gutenberg.org/ebooks/84) | Mary Shelley, *Frankenstein; or, The Modern Prometheus*，公版 |
| `server/test/fixtures/frankenstein.mobi` | Project Gutenberg #84 | 同上，MOBI 版本，公版 |
| `server/test/fixtures/pride-and-prejudice.azw3` | [Standard Ebooks](https://standardebooks.org/ebooks/jane-austen/pride-and-prejudice) | Jane Austen, *Pride and Prejudice*，Standard Ebooks 版本为 CC0 |
| `server/test/fixtures/sample.pdf` | 项目生成 | 测试用两页 PDF |
| `server/test/fixtures/sample.cbz` | 项目生成 | 测试用漫画压缩包 |
| `server/test/fixtures/sample.fb2` | 项目生成 | 测试用 FictionBook |
| `server/test/fixtures/sample.txt` | 项目生成 | 测试用纯文本 |
| `server/test/fixtures/encrypted.pdf` | 项目生成 | 测试用加密 PDF |

测试素材仅用于自动化测试，不随 `.fpk` 安装包分发。
