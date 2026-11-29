# 计算机视觉教学平台

平台为小学高年级提供像素观察和图像分类，为初中提供人工标注、目标检测核对和遮挡对照实验。整图分类和目标检测都在浏览器内运行。

- 不依赖服务器，所有计算在本机完成
- 小学训练页使用 IndexedDB 保存类别和照片。初中实践的照片、标注与表格保存在当前页，离开前可导出
- 纯静态 HTML/CSS/JS，无构建步骤，可直接托管在 GitHub Pages
- 小学训练页为三栏，初中平台按活动切换，窄屏时改为单列

## 初中单元 3 · 人工智能怎样识别图像中的物体

从首页右侧“初中”栏进入。三个活动分别对应 `detect.html#annotate`、`detect.html#audit` 和 `detect.html#pairs`，都可选三果、四果和六果果盘。

1. **给水果画框**选择苹果或橙子，分别给两个水果拖框。教师工具提供编号、重画、两框重叠度和标注导出。
2. **核对识别结果**运行 SSDLite MobileNetV2 COCO 模型。样图自动使用课堂参考框，显示找对、没找对和可以定位的错误。教师工具可切换人工标注、调节阈值并导出结果。
3. **遮住一部分再试**在同一张样图上选一个水果，比较原图和模拟遮挡图的检测结果。教师工具保留实拍照片的分组记录与导出。

同一标签页内切换活动可以复用已经打开的原图、人工标注和检测结果。导入标注前请打开与标注对应的同一份原图。第一次点击“运行检测”时，从站点加载约 18 MB 模型文件，机房可提前试跑一次。

`textbook/chapter3_junior.tex` 为初中实践手册的章节源文件，配图在相邻的 `figures/` 中，文件名按章号、图片序号和图片名排列，例如 `3-01-comparison.png`。总书主文件在导言区加载 `amsmath`、`tabularx` 和 `graphicx`，在正文的对应位置使用 `\input{textbook/chapter3_junior}`，然后用 XeLaTeX 编译总书主文件。

## 本地预览

浏览器安全策略不允许 `file://` 页面使用 Worker 和 IndexedDB，请用本地服务器打开：

```bash
cd ai-eye-lab
python -m http.server 8000
```

然后访问 <http://localhost:8000/>。

## 部署到 GitHub Pages

1. 将网页、脚本、样图和模型文件放在 `sdu-AI-teaching-lab` 仓库根目录。
2. 进入仓库 **Settings → Pages**：
   - Source 选择 **Deploy from a branch**
   - Branch 选择 **main**，目录选择 **/ (root)**
   - 保存。
3. Pages 完成发布后访问：

   <https://etherxuan.github.io/sdu-AI-teaching-lab/>

之后每次修改文件，推送到 `main` 即可自动更新。

## 文件结构

```
ai-eye-lab/
├── index.html          学段与活动入口
├── pixel.html          像素放大镜
├── train.html          小学图像分类训练
├── detect.html         初中三个目标检测活动
├── css/style.css       视觉样式（浅色科技感 / 青绿主色）
├── css/junior.css      初中平台布局与框类型样式
├── js/
│   ├── app.js          页面逻辑：类别、照片、训练、测试
│   ├── db.js           IndexedDB：类别与照片的本机存储
│   ├── features.js     照片预处理：居中裁剪、32×32、归一化
│   ├── worker.js       后台线程：RBF 核 SVM 训练与预测
│   ├── junior.mjs      标注、核对、对照记录与导出
│   ├── detection-core.mjs  交并比、候选框抑制和核对规则
│   ├── junior-samples.mjs  果盘样图、人工参照与遮挡模拟
│   └── fruit-model.mjs     浏览器端推理与 COCO 类别
├── assets/model/       站点内置的分类与检测模型
├── textbook/           初中单元教材与操作图
├── vendor/
│   ├── libsvm.js       libsvm-js 浏览器版（asm.js，约 300 KB）
│   └── LICENSE-libsvm  libsvm-js 的 MIT 许可证
├── favicon.svg
└── .nojekyll           告诉 GitHub Pages 不要用 Jekyll 处理
```

## 小学分类训练的技术说明

- **特征**：页面优先用内置 MobileNetV2 提取特征。模型无法使用时退回简易图像特征。
- **模型**：在 Web Worker 中标准化特征，再用 libsvm-js 的 C-SVC 与 RBF 核训练，`gamma` 为特征维数的倒数，`cost=10`。
- **结果条**：优先显示 SVM 的类别概率。缺少概率时使用邻近样本得分，文字答案取最高分对应的类别。
- **数据**：类别和 160×160 缩略图、特征向量一起存在 IndexedDB；刷新不丢，清除浏览器数据会丢。
- **性能**：类别超过 6 个或单类超过 20 张时，页面会提示“训练可能要等十几秒”，但不阻止。

## 已知边界

- GitHub Pages 是静态托管，**每个学生的数据只在自己这台设备上**，不能全班共享一份模型。
- 没有账号、云同步、模型导出/导入；“清空全部数据”会删除全部类别和照片。
- 摄像头拍照需要 HTTPS（GitHub Pages 满足）；桌面浏览器上“拍照”按钮通常会退化为选择文件。
- 测试照片如果曾被用于训练，准确率会虚高——这正是课堂上可以讨论的“训练集/测试集分开”问题。

## 许可

`vendor/libsvm.js` 来自 [libsvm-js](https://github.com/mljs/libsvm)，MIT 许可证，见 `vendor/LICENSE-libsvm`。目标检测权重来自 [TensorFlow.js COCO-SSD](https://github.com/tensorflow/tfjs-models/tree/master/coco-ssd)，许可证见 `assets/model/ssdlite_mobilenet_v2/LICENSE`。样图来源见 `assets/junior/CREDITS.md`。
