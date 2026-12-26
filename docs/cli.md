# 从终端操作实验几何工作台

在仓库根目录使用 Node 24+ 和 npm。CLI 与网页共用 Scene，场景 JSON 可双向导入。只读输入，新建输出目录。下面的目录名如已存在，请为本次运行换一个根目录。

```sh
npm ci --ignore-scripts
npm run build:cli
node build-cli/labgeo.mjs --help
node build-cli/labgeo.mjs schema
node build-cli/labgeo.mjs create examples/cli/plate.json --out run/base
node build-cli/labgeo.mjs create examples/cli/cylinder.json --out run/cyl
node build-cli/labgeo.mjs inspect run/base/scene.json examples/cli/query.json
node build-cli/labgeo.mjs edit run/base/scene.json examples/cli/candidate.json --out run/fit
python examples/cli/inspect_scene.py run/fit/scene.json
```

[XYθ 装样案例](./xytheta.md#用终端核对换件前后)演示生成常规场景，在网页换件，再用终端检查样品位置和受照状态。

[平板](../examples/cli/plate.json)使用实验室高度和四月参照，薄边沿样品 Y。[圆柱](../examples/cli/cylinder.json)用独立名义面板验证偏心束心。两个示例都是合成条件。近似面板只支持沿 LAB +Z 的束，输入束线上参考点到板的正距离、原始像素束心、尺寸和像素间距。示例中的 1200 mm 起于 z = 50 mm，受照重心到板约 1250 mm。面板有效面、支架位置和受照距离分别看 `active.panel`、`support_lab_mm` 和 `source_normal_distance_mm`。

`create` 的 `preset` 可选 lab 或 synthetic。后者保留无衍射参数的旧场景。指定 `panel` 时从机械装配建板。修改前用 `inspect` 查设备 ID、坐标系、关节和单位。可选[查询文件](../examples/cli/query.json)的各项独立，变换从 from 到 to，矩阵按行存储、左乘列向量。direct 是晶向，reciprocal 是晶面法向。

[编辑文件](../examples/cli/candidate.json)中的关节值为绝对读数，取向为晶体系到机械样品系的单位四元数 xyzw。可同时提供晶胞、衍射设置、样品形状或支架绝对位置。换样后查看 `compensation` 和 `geometry.active.beam_offset_mm`，不要同时指定自动补偿轴。改动通过整体验证后才写入新 scene.json。网页在「配置」里直接载入这个文件。

使用 `preset: "lab"` 且未指定名义面板时，新场景含 [`assembly.lab_rails`](./usage.md#移动大样品台与下游三机位)。`edit` 内的 `support` 仍输入支架绝对坐标，`x_mm` 范围 0–1300，对应共用横轨读数 650 − X。平板纵轨默认未关联，载入已关联快照后，`z_mm` 须在 `panel_zero_z_mm` 上下 1000 mm 以内。越界退出 2。旧快照、合成示例和自定义名义面板不自动加导轨。命令行参数保持原样。

实验室预设要求创建时圆柱对中或平板正入射且受照。用 `edit` 探索其他姿态，包括失照。名义面板与四月面板沿用同一默认实验室晶胞，也可显式设置材料。

stdout 是单个 UTF-8 JSON。用 `schema` 的 `summary.requests` 和 `summary.response` 取 API 1 请求及响应 Schema。配置格式见[场景 Schema](../schema/setup.schema.json)。退出 0 时检查完成状态与清单。退出 2 检查输入字段，3 表示计算未解析，4 检查读写、依赖或运行异常。只读命令不建目录。任何目录缺少有效 `manifest.json` 都不可视为完整交付。

照明未解析时，查询退出 3，仍在 summary 保留可用的几何与诊断。如果只需检查坐标或保存场景，给 `inspect` 或 `edit` 请求加 `"geometry_only": true` 跳过照明。此时照明与受照距离为 null。此选项不用于创建默认装夹或计算衍射。

本地验证用 `npm run test:cli`，安装 Edge 的机器再运行 `npm run test:e2e -- tests/browser/cli.spec.ts` 验证网页往返。

## 预测单帧与计算固定序列

```sh
node build-cli/labgeo.mjs predict run/fit/scene.json examples/cli/one.json --out run/prediction
node build-cli/labgeo.mjs scan run/fit/scene.json examples/cli/poses.json --out run/scan
python examples/cli/read_frames.py run/scan/manifest.json
node examples/cli/benchmark.mjs run/bench
```

[三帧请求](../examples/cli/poses.json)计算同一反射的 64 × 64 原始像素。中帧相对像素和约 997.14，两侧约 355.30 和 334.51。场景中需显式选择三维强度模型。此结果只用于合成回归。删去 `hkls` 才会按场景点阵和指标上限完整枚举。删去 `raw_roi` 计算整板，4288² 时每帧约 140 MiB。每帧独立从场景关节值 q₀ 出发，机械角 q = q₀ + sign × (ψ − ψ₀)。整批统一给 `psi_deg` 或 `delta_deg`，顺序不排序，允许同角复测，ID 必须唯一。可选 `budget.maxPixels` 与 `budget.maxEvaluations` 设置单帧积分预算。

从清单查帧 ID 和文件。私有报告逐 HKL 记录射线中心、信号、误差和状态。中心出板仍可能有信号，反之亦然。零信号、未枚举、失照、停止后未计算分别用 zero、not_enumerated、outside、not_computed。未解析帧停止整批，按错误回包定位。每帧 .f64 为小端 Float64 相对强度，v 行向下、u 列向右，整数为像素中心。局部原点取清单 grid.roi 的 u0、v0。用[标准库示例](../examples/cli/read_frames.py)逐行读回。清单与逐帧报告含私有输入，不能直接发给解题者。

## 看方向和像素

这些命令不启动浏览器。中文 SVG 在 Windows 检测 Microsoft YaHei，在 Linux 用 fontconfig 找 Noto Sans CJK SC 或思源黑体简体。查看 SVG 的机器也需要相应字体。

```sh
node build-cli/labgeo.mjs edit run/base/scene.json examples/cli/tilted.json --out run/tilt
node build-cli/labgeo.mjs render run/tilt/scene.json examples/cli/axes.json --out run/view
node build-cli/labgeo.mjs render run/cyl/scene.json examples/cli/cylinder-view.json --out run/cyl-view
node build-cli/labgeo.mjs render run/scan/manifest.json examples/cli/detector.json --out run/image
```

[平板视图](../examples/cli/axes.json)在 ψ₀ 下画出一组假设取向，输入视向为从样品中心指向观察者的 LAB 向量。面视沿束观察，图上 LAB +X 向左。箭头按三维方向投影，正对观察者的轴用“出”标注。[圆柱视图](../examples/cli/cylinder-view.json)从 ψ₀ 偏移 12°，外部读数与机械轴反向。缺少 sign 只画机械转向，不能给 delta_deg。sample_reference 可取 normal_only、unmarked、assumed、marked，分别表示仅知平板法向、未标记、装夹假设、有实物标记。crystal_reference 用 candidate、known、simulated 区分取向来源。图中机械 S 不赋予实物未知的切边或周向零位。axes.json 列出同源矩阵、投影基和三维角。非正交晶胞的实际晶向看下方单位向量。

[探测器视图](../examples/cli/detector.json)读取已完成 scan、predict 或公开观测包的帧 ID，逐像素映射为 8 位 PNG。示例固定灰度区间 [0,200]，不填则每帧单独拉伸，不能跨图比较亮度。公开包用中性编号，1 图像像素对应 1 raw 像素，保留全局原点，不推断毫米尺度。可运行 `node build-cli/labgeo.mjs render run/observations/manifest.json examples/cli/public-view.json --out run/check` 检查下例公开包的第二帧。

## 分开出题与预测

```sh
node build-cli/labgeo.mjs scan run/base/scene.json examples/cli/full-poses.json --out run/full
node build-cli/labgeo.mjs export-observations run/full/manifest.json examples/cli/public.json --out run/observations
python examples/cli/read_frames.py run/observations/manifest.json
node build-cli/labgeo.mjs create examples/cli/nominal.json --out run/approx
node build-cli/labgeo.mjs scan run/approx/scene.json examples/cli/full-poses.json --out run/comparison
```

先约定角窗、可见区域和公开条件。[示例扫描](../examples/cli/full-poses.json)保留所有枚举反射在矩形内的贡献。导出程序只给叠加像素、解码信息、中性编号和外部角度。另行提供允许的材料、装夹与机位先验。只分发新目录，保留私有输入、诊断与留出数据。不要把日志、命令或父目录一起交给做题者。

后两条命令用[独立近似面板](../examples/cli/nominal.json)预测相同角度和区域。自动测试还会在限制文件访问的独立进程中从观测索引重建请求，验证私有场景读取被拒。公开预设可重建已知四月标定，故此例只验证交接流程。真正盲测须在下游另选不公开真值，隔离执行身份、可读目录、服务与历史记录。

## 从服务器截取三维视图

只有 `screenshot` 使用 Playwright 和浏览器。保留构建生成的同版 `viewer.js`、`labgeo.mjs` 和 npm 依赖。Windows 使用已装的 Edge 和微软雅黑。Linux 需要 Chromium 运行库、fontconfig 与 Noto Sans CJK SC 或思源黑体简体版。可在独立目录安装对应的 Chromium headless shell。只做计算时可单独复制 `labgeo.mjs`，正交图仍需要中文字体。

```sh
# Linux，已有对应版本可跳过安装。后续调用沿用同一个 PLAYWRIGHT_BROWSERS_PATH。
export PLAYWRIGHT_BROWSERS_PATH="$PWD/artifacts/browsers"
./node_modules/.bin/playwright install --only-shell chromium

# 沿用开头创建的两份装夹
node build-cli/labgeo.mjs screenshot run/base/scene.json examples/cli/apparatus.json --out run/apparatus
node build-cli/labgeo.mjs screenshot run/base/scene.json examples/cli/hexapod.json --out run/hexapod
node build-cli/labgeo.mjs screenshot run/base/scene.json examples/cli/panel.json --out run/panel
node build-cli/labgeo.mjs screenshot run/base/scene.json examples/cli/illumination.json --out run/light
node build-cli/labgeo.mjs screenshot run/cyl/scene.json examples/cli/macro.json --out run/macro
node build-cli/labgeo.mjs screenshot run/base/scene.json examples/cli/camera.json --out run/custom
```

用网页「配置」载入输出的 `scene.json`，选择相同设备、诊断图层和相机预设可复查。截图只包含三维视口、LAB 方位和目标深度标尺。衍射图另用 `render` 读取数值帧。不要把包含完整场景的截图目录当作公开观测包。

| 字段 | 如何设置 |
|---|---|
| `camera` | 网页预设 `all`、`apparatus`、`hexapod`、`sample`、`illumination`、`macro` 或 [`panel`](../examples/cli/panel.json)。平板近景需要三机位导轨，取景包含遮板整个行程。六轴近景优先取选中的六轴台，否则取第一台，无六轴台时拒绝该预设。也可[明确指定相机](../examples/cli/camera.json)的 LAB 位置和注视点，单位 mm，使用全景图层、LAB +Y 向上、42° 垂直视场。视向不能平行 Y，目标距离在 (1, 10000) mm 内。 |
| `layers` | `off` 关闭坐标诊断。其余按网页选择 `crystal`、`lattice`、`devices` 或 `all`，仍受场景 display 开关限制。可用 `selected_device_id` 选择设备。 |
| `width`、`height`、`pixel_ratio` | CSS 宽 480–2560、高 320–1600，比例 1 或 2。输出宽高各乘该比例。标尺随相机变化，只在目标深度成立。 |

读取完成清单的 `view` 核对实际相机、图层、样品、标尺和就绪信息。`scene_sha256` 对随附的场景文件字节计算。一次调用使用独立空白页，拒绝网络请求，等待字体和渲染队列完成并核验 WebGL 像素。启动限时 20 秒，取景限时 30 秒。运行依赖缺失、空画布或渲染异常退出 4，无完成清单。
