# 已完成的 Spec

保存已完成阶段的需求、实现、评审和验收记录。归档不表示实物尺寸已经标定，也不自动接受后续功能。

| Spec | 目标与结论 |
|---|---|
| [G0/G1 装配、运动学与晶体学](./20261109_issue38_g0_g1_minimal_spec.md) | 2026-11-11由Maintainer正式接受，交付登记Merge Ready |
| [实时单晶衍射预览](./20261111_diffraction_preview_spec.md) | 首版与网页反馈完成，交付登记Merge Ready |
| [#3 A 三维倒易斑到像素图像](./20261113_issue3_reciprocal_spot_forward_spec.md) | A 的 synthetic 前向模型与界面验收完成，登记 Merge Ready；用户授权合并发布，B 暂缓 |
| [样品模型、装样与衍射照明](./20261201_shared_sample_model_spec.md) | 大小样品分别装样，三维与衍射使用同一几何。默认对中和 3 mm 偏心对照已在线上验证。[PR #6](https://github.com/David-JA/lab-frame-experimental-geometry/pull/6) |
| [台面行程与实验室坐标](./20261201_stage_axes_in_lab_spec.md) | 台面和升降电机显示当前 LAB 正向，用模型中样品移动前后的位置差验证方向与符号。 |

这些 Spec 归档前位于`discuss/`，旧地址保留短导航。当前实现、维护入口见[项目维护记忆](../project_memory.md)；仍在维护的尺寸依据见[高度记录](../../discuss/20261110_lab_height_survey.md)。后续工作由[高度复测 #2](https://github.com/David-JA/lab-frame-experimental-geometry/issues/2)及[模拟扩展 #3](https://github.com/David-JA/lab-frame-experimental-geometry/issues/3)中暂缓的 B 分别跟踪。
