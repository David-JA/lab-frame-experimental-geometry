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

[平板](../examples/cli/plate.json)使用实验室高度和四月参照，薄边沿样品 Y。[圆柱](../examples/cli/cylinder.json)用独立名义面板验证偏心束心。两个示例都是合成条件。近似面板只支持沿 LAB +Z 的束，输入束线上参考点到板的正距离、原始像素束心、尺寸和像素间距。示例中的 1200 mm 起于 z = 50 mm，受照重心到板约 1250 mm。面板有效面、支架位置和受照距离分别看 `active.panel`、`support_lab_mm` 和 `source_normal_distance_mm`。

`create` 的 `preset` 可选 lab 或 synthetic。后者保留无衍射参数的旧场景。指定 `panel` 时从机械装配建板。修改前用 `inspect` 查设备 ID、坐标系、关节和单位。可选[查询文件](../examples/cli/query.json)的各项独立，变换从 from 到 to，矩阵按行存储、左乘列向量。direct 是晶向，reciprocal 是晶面法向。

[编辑文件](../examples/cli/candidate.json)中的关节值为绝对读数，取向为晶体系到机械样品系的单位四元数 xyzw。可同时提供晶胞、衍射设置、样品形状或支架绝对位置。换样后查看 `compensation` 和 `geometry.active.beam_offset_mm`，不要同时指定自动补偿轴。改动通过整体验证后才写入新 scene.json。网页在「配置」里直接载入这个文件。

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
