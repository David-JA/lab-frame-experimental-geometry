# 已完成的 Spec

保存已完成阶段的需求、实现、评审和验收记录。归档不表示实物尺寸已经标定，也不自动接受后续功能。

| Spec | 目标与结论 |
|---|---|
| [G0/G1 装配、运动学与晶体学](./20261109_issue38_g0_g1_minimal_spec.md) | 2026-11-11由Maintainer正式接受，交付登记Merge Ready |
| [实时单晶衍射预览](./20261111_diffraction_preview_spec.md) | 首版与网页反馈完成，交付登记Merge Ready |
| [#3 A 三维倒易斑到像素图像](./20261113_issue3_reciprocal_spot_forward_spec.md) | A 的 synthetic 前向模型与界面验收完成，登记 Merge Ready；用户授权合并发布，B 暂缓 |
| [样品模型、装样与衍射照明](./20261201_shared_sample_model_spec.md) | 大小样品分别装样，三维与衍射使用同一几何。默认对中和 3 mm 偏心对照已在线上验证。[PR #6](https://github.com/David-JA/lab-frame-experimental-geometry/pull/6) |
| [台面行程与实验室坐标](./20261201_stage_axes_in_lab_spec.md) | 台面和升降电机显示当前 LAB 正向，用模型中样品移动前后的位置差验证方向与符号。 |
| [装调与照明观察](./20261212_instrument_workbench_spec.md) | 微距、LAB 方位、装置外观与照明计算完成本地验收，登记 Merge Ready。 |
| [三维高斯预览与统一衍射图](./20261212_progressive_gaussian_preview_spec.md) | 后台渐进采样、锁定与平移、自动和手动灰度完成[合并前验证](../validation/gaussian-preview/README.md#分支合并前验证)，登记 Merge Ready。 |
| [终端实验几何工作台](./20261214_headless_workbench_spec.md) | 场景编辑、扫描、公开观测和三维截图通过[合并前复核](../validation/headless/README.md#合并前复核)，登记本地 Merge Ready。 |
| [大样品台与下游三机位平台](./20261218_lab_platform_spec.md) | 两套横轨、三座独立换距和升降、平板读数关联、升降遮罩和装置近景通过[合并前验收](./20261218_lab_platform_spec.md#合并前验收)，登记本地 Merge Ready。 |
| [XYθ 一体台换件预演](./20261226_xytheta_swap_spec.md) | 120 mm 常规示意与 132 mm 仅作模拟的换件比较、撤销、保存和终端复核通过[合并前验收](./20261226_xytheta_swap_spec.md#合并前验收)。2026-12-26 完成 [Pages 发布核验](./20261226_xytheta_swap_spec.md#发布核验)。 |
| [收起装置栏与联动 FCC 晶胞](./20261231_fcc_cell_link_spec.md) | 装置栏独立收放、亮面与正负反射标注、运动采样同步与[晶面族筛选](./20261231_fcc_cell_link_spec.md#晶面族筛选与合并前复核)通过合并前复核。 |

归档前的 `discuss/` 地址保留导航。当前操作见[使用说明](../usage.md)，实现和验证入口见[项目维护记忆](../project_memory.md)。Merge Ready 记录合并准备状态，线上版本以 [Pages 部署记录](https://github.com/David-JA/lab-frame-experimental-geometry/actions/workflows/pages.yml)为准。

[高度复测 #2](https://github.com/David-JA/lab-frame-experimental-geometry/issues/2)已关闭，尺寸依据见[高度记录](../../discuss/20261110_lab_height_survey.md)。[现场采集与可组合样品台 #7](https://github.com/David-JA/lab-frame-experimental-geometry/issues/7)跟踪设备与装配资料。[模拟扩展 #3](https://github.com/David-JA/lab-frame-experimental-geometry/issues/3)中的 B 阶段仍暂缓。
