# Humanoit 简体中文界面

编辑器默认使用英文。打开**设置 → 常规 → 编辑器**（Settings → General → Editor），在 **Language** 中选择**简体中文**，点击 **Save**。界面会立即切换，无需重新加载项目。浏览器会记住你的选择。点击 **Cancel** 可放弃更改。

## 本地运行

使用 Node.js 22.12 或更高版本。先按[浏览器预览说明](packages.md#browser-preview)准备私有资源目录，在仓库根目录的 `.env.local` 文件中将 `HUMANOIT_PREVIEW_HOME` 设为该目录的绝对路径。请将私有资源保存在仓库之外。然后在仓库根目录运行以下命令。

```sh
npm ci
npm run dev
```

用桌面版 Chrome 或 Edge 打开[本地编辑器](http://localhost:5848/)，点击 **New Project**。浏览器首次使用时将下载约 83 MB 的角色数据。浏览器预览无需安装 Companion。布料模拟等本地工具需要另行[设置 Companion](companion.md#optional-models-and-solvers)。

## 快速试用

1. 在**身体 → 参数**里搜索“身高”或“Height”，点击数值输入目标。固定身高后可继续调整其他尺寸。
2. 在**面部 → 表情**里尝试微笑。按 **F** 让全身适应视口。
3. 在**设置 → 常规 → 编辑器**中选择测量单位。导出前先保存可编辑项目。

当前翻译覆盖常用面板、操作提示、设置、导出选项与从简体中文编辑器打开的 Companion 连接授权页。部分专业工具、第三方说明和错误消息仍会显示英文。请以原始许可文本为准。

## 贡献翻译

界面词条位于 [zh-CN.json](../src/app/i18n/zh-CN.json)，含数值的动态文案由 [zh-CN.js](../src/app/i18n/zh-CN.js) 里的规则合成，[engine.js](../src/app/i18n/engine.js) 只负责按当前语言合成。新增一种语言：复制 `zh-CN.js` 或 `de.js` 改译，再在 [locales.js](../src/app/i18n/locales.js) 登记一行，设置里的语言列表会自动多出这一项。新增面向用户的文本时，保留程序标识、快捷键、单位和文件扩展名。可在显示项目名等原始内容的元素上设置 `translate="no"`。

运行 `npm run test:public` 检查词条。安装桌面版 Chrome 后，可运行 `npm run build:web` 和 `node scripts/qa/editor-locale.mjs` 检查语言切换、偏好保存和动态控件。
