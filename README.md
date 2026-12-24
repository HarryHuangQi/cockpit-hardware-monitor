# Cockpit Hardware Monitor

作者 **HarryHuangQi** · [MITNC-1.0](LICENSE) · © 2026 HarryHuangQi

在 Cockpit 里查看 Linux 服务器的温度、负载、硬盘位置和阵列状态。点击 RAID 成员可以定位到背板槽位，查看磁盘协商速率、SMART 读数和对应的 SAS PHY 错误增量。

![浅色主题的硬件总览，使用模拟数据](docs/dashboard.png)

[深色平板布局](docs/tablet-dark.png) · [手机布局](docs/mobile.png) · [安装、配置与卸载](INSTALL.md)

## 先在本机看效果

源码包含离线示例，需要 Python 3.10 或更高版本。在仓库根目录运行以下命令，Windows 也可双击 `Preview.cmd`。

```sh
python -B tools/preview.py --offline
```

打开 [本地预览](http://127.0.0.1:8787/?demo)。演示页面标有「模拟数据」，使用程序生成的虚构设备和负载曲线，不读取本机硬件，不需要 SSH。关闭预览服务可按 Ctrl+C。

## 功能

| 页面 | 可以查看的内容 |
| --- | --- |
| 总览 | 负载曲线、功耗、进出风温差、告警和阵列成员 |
| GPU | NVIDIA 核心、显存、功耗、温度、ECC 和计算进程 |
| CPU / 内存 | 插槽、NUMA、逻辑线程、内存、交换空间和 hwmon |
| SAS / 背板 | SES 槽位、磁盘位置、PHY 错误增量、HBA 链路与可选的 ROC 温度 |
| 磁盘 / RAID | 整盘与 Linux MD 阵列 I/O、同步与降级状态、SMART、挂载点、SATA 和 NVMe 协商速率 |
| 网络 | 物理及虚拟接口、协商速率、双向吞吐、丢包与错误 |
| IPMI | 温度、风扇、电压、功率、离散事件及传感器阈值 |

生产端复用 Cockpit 登录和通道，不增加监听端口、外部 CDN 或后台服务。硬件采集只读。选装工具和管理员权限只影响对应的读数，未提供的指标显示横线或说明。

- **盘位** 默认按 SES 逻辑编号排列，每行四个。特定机箱可自行配置 12 个前置槽、2 个后置槽和机箱内 M.2，见[配置示例](examples/config.example.json)。
- **链路** SATA 取对应 ATA 端口或序列号匹配的 SMART 当前速率。NVMe 展示当前 PCIe 速率与通道数。扩展器 PHY、控制器上行链路和盘端速率分开显示。
- **采样** 快速指标默认每 2 秒，硬件状态每 8 秒，清单每 2 分钟，卡温每分钟，SMART 每 5 分钟。IPMI 从 45 秒起自动调整。曲线最多保留 300 个采样点，页面隐藏时暂停。
- **日志** 默认关闭。可选用指定独立文件系统记录 JSON Lines，单文件最多 500 MB，含当前文件共保留 10 个。详细限制见[安装说明](INSTALL.md)。

## 构建和安装

服务器需要 Linux、Cockpit 360+、Python 3.10+ 和 lsblk。构建机另需 Node.js 20+。构建不需要下载前端运行时依赖。

```sh
python -B tools/release.py build
```

输出为 `dist/cockpit-hardware-monitor-install.zip` 及 SHA-256 校验文件。按 [INSTALL.md](INSTALL.md) 手动安装到当前用户目录，或通过 OpenSSH 脚本预检、部署和回滚。默认安装不使用 sudo。管理员只读程序需单独启用。

## 开发与测试

如需实时预览，在本机 OpenSSH 配置中准备好非 root 主机别名，用 `MONITOR_SSH` 指定该别名，再运行 `python -B tools/preview.py`。打开 [实时页面](http://127.0.0.1:8787/)。SSH 预览通过标准输入临时运行普通用户采集器，不部署文件，不记录日志。没有设置别名时进入离线模式。实时读取失败时不会切换到模拟数据。

以下测试需要本机安装 Chrome，运行前请先关闭占用 8787 端口的预览服务。

```sh
npm ci --ignore-scripts
npm test
npm run build
npm run test:browser
```

单元测试覆盖差分、设备更换、阵列降级、日志轮转和安装回滚。浏览器测试使用模拟 Cockpit 通道和离线页面，覆盖桌面、平板与手机尺寸。测试不会连接服务器。

## 分享诊断信息

`local/`、`dist/`、日志和设备配置已列入忽略规则。提交问题前请检查终端输出和截图中的主机名、IP、设备序列号、WWN、挂载路径及进程名。建议用离线示例复现界面问题。


## 生成发布文件

运行 `python -B tools/source_zip.py` 可以按文件清单生成源码包。提交新文件后，请同步更新脚本中的清单。两种压缩包都输出到 `dist/`。

| 文件 | 用途 |
| --- | --- |
| `cockpit-hardware-monitor-source.zip` | 完整源码、测试、示例、工作流和文档 |
| `cockpit-hardware-monitor-install.zip` | 已构建的用户插件、维护脚本和安装说明 |
| `*.zip.sha256` | 对应压缩包的 SHA-256 校验值 |

## 许可

本项目采用 [MIT + NO CLAUDE License 1.0](LICENSE)。除许可中列明的排除方外，允许使用、修改、分发和商业使用。分发时请保留版权声明和完整许可文本。第三方依赖适用各自的许可。

[协议项目与适用范围](https://github.com/the-shop/mitnc)
