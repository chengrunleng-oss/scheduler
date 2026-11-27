# 视觉基线图片

本目录保存需要随 Git 保留的界面验收截图。临时调试产物继续放在项目根目录的 `output/`，可以整目录删除。

## 图片目录

- [工作区空状态](workspace-empty.png)
- [工作区概览](workspace-overview.png)
- [标准桌面布局](workspace-standard.png)
- [平板布局](workspace-tablet.png)
- [手机布局](workspace-mobile.png)
- [桌面导入中心](import-center.png)
- [手机导入中心](import-center-mobile.png)

以上七张图片从 `output/playwright/` 原样迁入。历史反馈记录中的旧路径对应本目录下的同名图片，历史记录保留原文。

## 重新采集

在项目根目录运行 `npm run visual:baseline`。脚本会将全部十张基线写入本目录，包括工作区全屏、组合排序桌面与手机的三个补充场景；本次迁移只保留已有七张图片，没有重新采集。
