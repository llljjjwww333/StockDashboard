# 策略目录与研究流程扩展

## 官方资料对照

- [QuantConnect Alpha 模型](https://www.quantconnect.com/docs/v2/writing-algorithms/algorithm-framework/alpha/supported-models)：核查EMA、MACD、RSI、历史收益等信号类别和可配置参数。
- [QuantConnect 参数优化](https://www.quantconnect.com/docs/v2/cloud-platform/optimization/getting-started)：核查参数范围、步长、目标指标、实验表格、打开候选回测、导出与中止流程。
- [QuantConnect 框架](https://www.quantconnect.com/docs/v2/writing-algorithms/algorithm-framework/overview)：核查信号、持仓构建、风控、执行模块划分。
- [Backtrader 指标定义](https://www.backtrader.com/docu/indautoref/)及[滑点](https://www.backtrader.com/docu/slippage/slippage/)：核查指标公式、平滑方法与成交建模。
- [TA-Lib CCI源实现](https://raw.githubusercontent.com/TA-Lib/ta-lib/main/src/ta_func/ta_CCI.c)：核查CCI按当前窗口同一均值计算平均绝对偏差的定义。

## 已实现

| 研究能力 | 本轮实现 |
| --- | --- |
| 策略发现 | 15个独立规则模板，4组分类、搜索、载入 |
| 趋势 | SMA、EMA、MACD、通道突破、Keltner、Supertrend、ADX |
| 动量 | ROC并结合价格趋势过滤 |
| 均值回归 | 布林、Wilder RSI、Stochastic、CCI、Williams %R |
| 量价 | 放量突破、OBV快慢EMA与价格趋势过滤 |
| 参数模型 | 共享元数据生成表单、参数摘要、默认值、边界校验与预热长度 |
| 参数研究 | 一维或二维扫描，最多81组；15策略默认参数统一区间对比 |
| 样本外 | 60/40、70/30、80/20时间划分；各段至少20个交易日 |
| 可比性 | 用全部候选的最大预热期确定统一开始日，使用一致日期和成本 |
| 目标排序 | 样本内夏普、收益或低回撤；样本外不参与排序和平局处理 |
| 实验结果 | 热力图、双样本指标表、载入参数、实际进度、中止、JSON导出 |
| 实验状态 | 站内切页保留结果；切页取消正在运行的任务；已完成部分仍可导出 |

规则依据共享目录中的entry/exit定义；这些是本项目明确定义的经典策略模板，并不等同于逐一移植外部平台Alpha模型代码。

## 实现与计算

- 统一 `strategyCatalog` → 参数验证 → 预热 → `strategySignals` → 仓位/风控 → 成交/费用 → 统计流程。原三个策略的预热和交易口径保留。
- 图表与策略共用 `technicalSeries` 的SMA、EMA、布林、RSI、ATR、OBV、CCI、ROC等计算，避免重复指标实现。
- EMA以完整SMA窗口初始化；RSI和ADX使用Wilder平滑；ATR使用有前收盘信息的首个完整TR窗口初始化，与Backtrader对齐。该ATR初始化也应用到图表。
- Stochastic采用原始%K和简单平均%D，低位上穿入场、下穿或到达高位退出。KDJ图表的原有递推保持独立语义。
- 样本内只传入训练终点之前的行情，末日收盘平仓并计成本；样本外独立账户从下一交易日开始，指标可读取此前预热行情，不能在训练段成交。
- 候选参数无效时在表中保留错误；可用候选统一区间。无有效组合、区间不足等直接报错。日线数据要求在普通回测和实验中共用，快照数据不能用于实验。
- 导出文件共用下载辅助函数，所有报告仍记录数据、参数和结果；保存报告兼容已有v2记录。

## 验证

- 前端189项单元测试、生产构建和ESLint通过。
- `strategy-indicator-reference-check.json`：300根合成OHLC，12条指标序列与Backtrader 1.9.78.123逐点一致；CCI通过独立pandas滚动窗口MAD核对。容差1e-7相对量级，所有比较通过。Backtrader内置CCI对历史滚动均值偏差再次平滑，与本项目当前窗口MAD定义不同，因此未将其当作CCI数值参照。
- 新测试覆盖15策略默认配置、不同信号行为、全策略未来数据独立、平盘、已知指标数值、成交量要求、公共样本日期、训练/验证隔离、训练排序、无效组合及计算上限。
- `strategy-platform-check.json`：1366和1920宽度，15策略实际逐个运行，目录筛选、动态参数、9组扫描、样本外热力图、实验下载、无效输入不覆盖、81组任务中止、15策略对比、载入/回测/保存/重载、英文浅色；无脚本错误和页面横向溢出。
- `strategy-desktop-check.json`：1366/1440/1920的原PC布局及保存对比流程回归通过。
- `chart-csv-check.json`：共用下载函数改造后的实际文件导出、精度、缓存、下载失败恢复等回归通过。
- `public-entry-check.json`：真实公网HTTP200，AAPL供应商缓存日线；9组扫描和15策略样本内/样本外对比完成，15/15成功，无脚本错误。

## 后续平台能力边界

本轮对齐经典信号与参数研究层。跨标的组合资金账户、横截面因子/财务点时数据、长周期历史扩展、分钟/Tick撮合、自定义代码沙盒、服务器任务队列和券商实盘适配尚未实现。本项目不将这些功能列为已上线能力。
