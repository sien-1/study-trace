# 学迹 · 个人学习工作台

学迹是一个桌面优先、本地保存、只给自己使用的学习 MVP。它把每日任务、学习记录、课程知识点、英语与日语进度、项目工作记录和文件归纳在同一个工作台里。

当前版本使用演示数据启动，可以直接完成任务、上传附件、调整知识点状态和导出备份，用来验证核心流程。真实学习数据只保存在当前浏览器中，不会进入公开仓库。

公开演示站：<https://sien-1.github.io/study-trace/>

## 本地运行

推荐使用 Chrome 或 Edge，并优先通过本地服务器打开：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\serve.ps1
```

脚本会在 `127.0.0.1:4173` 启动本地页面并打开浏览器。也可以直接双击 `index.html`，但推荐使用本地服务器，方便浏览器稳定管理本地附件。

提交前可运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\validate-project.ps1
```

## 首版能力

- 今日任务与待安排任务
- 五门课程、英语、日语独立管理
- 知识点状态与学科进度
- 一分钟任务打卡
- 项目工作记录、待办与文件库
- 学习记录搜索和附件下载
- XP、等级和累计成长反馈
- 数据与附件完整备份、恢复
- 本地保存，不依赖账号或云服务

## 当前边界

首版不包含打卡照片、番茄钟、云同步、账号登录、定时推送、手机 App、小程序、公开个人主页、AI 自动排程和项目里程碑。项目页面已经为里程碑保留扩展位置。

附件支持 PDF、Word、PowerPoint、Excel、Markdown、TXT、JPG 和 PNG，单个文件不超过 50 MB。

## 数据与公开仓库

- 任务、知识点、总结和复盘保存在浏览器 `localStorage`。
- 附件保存在浏览器 `IndexedDB`。
- 完整备份会导出为 `.xueji-backup` 文件，其中包含附件内容。
- 真实备份、附件和个人学习资料不得提交到 Git。
- 清空浏览器站点数据会清除本地内容，请定期导出备份。

## 目录

```text
study-trace/
├─ index.html
├─ styles.css
├─ app.js
├─ serve.ps1
├─ tools/
│  └─ validate-project.ps1
├─ docs/
│  ├─ requirements.md
│  ├─ page-flow.md
│  └─ sop-checklist.md
├─ .gitignore
├─ .github/workflows/
│  ├─ validate.yml
│  └─ pages.yml
└─ README.md
```
