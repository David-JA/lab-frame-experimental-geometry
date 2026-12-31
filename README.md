# SSRF-BL12SW 实验几何工作台

在同一个实验室坐标系中调整样品台、查看光束是否照到样品，并在探测器上检查理想单晶的预测衍射斑。三维画面和衍射计算使用同一套样品尺寸、位置和姿态。

[在线试用](https://david-ja.github.io/lab-frame-experimental-geometry/) · [使用说明](./docs/usage.md) · [更新日志](./CHANGELOG.md) · [提交反馈](https://github.com/David-JA/lab-frame-experimental-geometry/issues/new/choose)

说明与当前代码对应。在线站点使用 `main` 最近一次成功部署的版本。预览中的强度为相对几何信号，装置尺寸含粗测与示意值。工作台不连接真实设备，不能据此判断运动安全或预测实验计数。

## 开始试用

从默认实验室配置出发，可以先完成一次束样对中检查和一次峰形观察。

1. 点“微距”查看小样品与光束。在 XYθ 一体位移台把“台面 X”设为 3 mm，再点“微距”，可看见束样间隙。把 X 恢复为 0 mm。
2. 打开“衍射预览”。默认使用三维高斯，也可选三维均匀球。点“展开全局图”，对准斑点滚动滚轮，按住左键或中键拖动。松手后查看图下的实际采样精度。
3. 双击目标位置，锁定 **256×256 个原始像素**。按 Esc 回到侧栏。直接拖动图像可重新定位，松手后锁在新位置。样品转动时观察区留在同一组探测器坐标上。
4. **比较不同姿态的亮度前，点灰度条上的“固定”。** 默认“自动 ±3σ”会随图像调节黑白点。拖动两端三角或输入数值也会固定范围。点“峰值”可看清强峰内部层次。

想同时看装置、晶胞和衍射图，点三维区右下的“晶胞”，再打开“衍射预览”。用左上角侧栏按钮腾出空间。悬停一个亮斑，找到对应的[晶面和正负指数](./docs/usage.md#观察晶胞与亮面)。

想知道换一台更高的 XYθ 会怎样，可按[单晶装样案例](./docs/xytheta.md)预览 120 mm 常规示意台与 132 mm 模拟台的差异，并检查换件后是否仍受照。

在“配置”中保存 JSON 可保留装配、姿态和当前模型的全板灰度设置。相机、观察区与锁定区的独立灰度只在会话中保留。详见[保存、载入与复位](./docs/usage.md#保存载入与复位)。

## 观察光束与样品

点“全景”查看两套平台。选“探测器支撑架”，依次点“平板 650”“PDF 450”“相机 -465”，观察三座一起横移。选“大样品台”可单独横移、升降和转动台面。详见[运动范围和读数关联](./docs/usage.md#移动大样品台与下游三机位)。

“照明近景”保留滑台，适合比较换样前后的尺寸和位置。“微距”只看活动样品和入射束。“装置近景”“样品近景”和“全景”恢复整套装配。三维视图中左键旋转，中键平移，滚轮缩放。左下角是 LAB 方位，右下角标尺只适用于相机目标深度。

| 我想检查 | 入口 |
|---|---|
| 样品是否实际受照，换样后高度如何补偿 | [受照检查和默认装样](./docs/usage.md#检查样品是否受照) |
| 台面 X/Y 对应哪个 LAB 方向，如何调整探测器位置 | [运动与探测器调整](./docs/usage.md#默认装样与运动) |
| 如何在同一组探测器像素上比较不同姿态 | [选峰、放大与锁定](./docs/usage.md#在同一张图上找峰和比较姿态) |
| 为什么宽斑会变暗，何时需要调整黑白点 | [动态范围](./docs/usage.md#调整动态范围)和[预览精度与异常提示](./docs/usage.md#读懂精度与异常提示) |

## 本地运行

需要 Node.js 24 或更高版本和 npm。已有工作副本时，在目标分支的仓库根目录从安装依赖开始。

```sh
git clone https://github.com/David-JA/lab-frame-experimental-geometry.git
cd lab-frame-experimental-geometry
npm ci --ignore-scripts
npm run dev
```

开发服务绑定本机，通常为 <http://127.0.0.1:5173/>。场景配置和图像计算在浏览器内完成，公式排版按需从 jsDelivr 加载 KaTeX。测试、构建与 Pages 发布方式见[维护说明](./docs/project_memory.md#验证和发布入口)。

公开版使用自建示意模型，不需要厂商 CAD 文件。维护者可查阅[可选设备外观与发布检查](./docs/cad-display.md)。

## 终端与脚本

在服务器运行 `npm run build:cli` 后，可从终端创建和修改场景、逐帧模拟固定角窗、导出公开观测包，画出 ψ₀ 下的三套坐标轴和衍射图。以上步骤无需浏览器。用网页载入同一份场景复查装夹，或选装无头浏览器导出三维视口。见[命令行说明与 Python 示例](./docs/cli.md)和[验收记录](./docs/validation/headless/README.md)。

## 反馈

欢迎在[公开试用与反馈 #1](https://github.com/David-JA/lab-frame-experimental-geometry/issues/1)讨论使用体验，或[提交问题](https://github.com/David-JA/lab-frame-experimental-geometry/issues/new/choose)。请说明现象、预期和复现步骤。尺寸请注明单位和参考面，图像问题请附采样状态与灰度设置。公开上传前请检查配置和截图中是否含有不宜公开的信息。

[现场采集与可组合样品台 #7](https://github.com/David-JA/lab-frame-experimental-geometry/issues/7)跟踪设备外形、接口和装配依据。[衍射预览 #3](https://github.com/David-JA/lab-frame-experimental-geometry/issues/3)中的真实实验强度预测仍暂缓。

### 后续计划

优先建立[单晶实验案例库 #9](https://github.com/David-JA/lab-frame-experimental-geometry/issues/9)，再补齐 [CLI 换件预演 #10](https://github.com/David-JA/lab-frame-experimental-geometry/issues/10)，随后研究[换件后的对中辅助 #11](https://github.com/David-JA/lab-frame-experimental-geometry/issues/11)。更多设备的接入条件见[维护待办](./docs/project_memory.md#维护待办)。

## 文档导航

| 文档 | 用途 |
|---|---|
| [使用说明](./docs/usage.md) · [更新日志](./CHANGELOG.md) | 日常操作、配置兼容性与版本变化 |
| [项目维护记忆](./docs/project_memory.md) | 模块入口、坐标约定、验证与发布 |
| [终端与 Agent 接口 Spec](./docs/archive/20261214_headless_workbench_spec.md) · [验收记录](./docs/validation/headless/README.md) | 无浏览器计算、原始像素、坐标图和三维截图的分阶段验收 |
| [装调与照明观察](./docs/archive/20261212_instrument_workbench_spec.md) | 取景、装置外观、照明积分与性能对照 |
| [衍射预览设计](./docs/archive/20261212_progressive_gaussian_preview_spec.md) · [验证记录](./docs/validation/gaussian-preview/README.md#统一衍射图与锁定区域) | 渐进采样、区域积分、操作时序和灰度 |
| [三维反射斑前向模型](./docs/archive/20261113_issue3_reciprocal_spot_forward_spec.md) · [数值核验](./docs/validation/issue3-forward/README.md) | 三维倒易斑、Ewald 球面与原始像素积分 |
| [装样几何](./docs/archive/20261201_shared_sample_model_spec.md) · [尺寸与高度记录](./discuss/20261110_lab_height_survey.md) | 样品装配、图纸、粗测依据与更正沿革 |
| [平台结构与运动 Spec](./docs/archive/20261218_lab_platform_spec.md) · [现场资料](./discuss/20261218_lab_rails.md) | 两套横轨、三机位运动、平板读数关联与验收，附 PILATUS3 S 2M 型号图 |
| [Spec 归档](./docs/archive/README.md) | 各阶段设计、验收范围与历史记录 |

[Obsidian #38](https://github.com/David-JA/obsidian/issues/38) 记录 G0/G1 的正式验收，[Parent #32](https://github.com/David-JA/obsidian/issues/32) 跟踪上层虚拟实验项目。

## 许可

源码和原创文档采用 [MIT License](./LICENSE)。第三方依赖与参考图的授权范围见 [NOTICE](./NOTICE.md)。
