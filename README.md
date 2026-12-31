# Cockpit Hardware Monitor

[中文](#中文) · [English](#english) · [Releases](https://github.com/HarryHuangQi/cockpit-hardware-monitor/releases/latest) · [MITNC-1.0](LICENSE)

## 中文

在 Cockpit 里查硬盘位置、阵列状态和服务器温度。点开 Linux MD 的成员盘，可以查看槽号、协商速率和 SAS 链路错误。使用硬 RAID 时，面板会分开显示虚拟盘和控制器报告的物理盘。

### 安装

服务器需要 Linux、Cockpit 360 或更高版本、Python 3.10 或更高版本，以及 `lsblk`。

1. 从 [Releases](https://github.com/HarryHuangQi/cockpit-hardware-monitor/releases/latest) 下载安装包 `cockpit-hardware-monitor-install.zip` 和同名的 `.sha256` 文件。
2. 首次安装时，在服务器上用登录 Cockpit 的普通账号进入下载目录，然后执行下面的命令。

<a id="install-commands"></a>

```sh
sha256sum -c cockpit-hardware-monitor-install.zip.sha256 &&
unzip cockpit-hardware-monitor-install.zip -d hardware-monitor-install &&
cd hardware-monitor-install &&
(cd dist/hardware-monitor && sha256sum -c SHA256SUMS) &&
mkdir -p "$HOME/.local/share/cockpit" &&
mkdir -m 700 "$HOME/.local/share/cockpit/hardware-monitor" &&
cp dist/hardware-monitor/* "$HOME/.local/share/cockpit/hardware-monitor/"
```

重新登录 Cockpit，点击侧栏的「硬件监控」或 **Hardware Monitor**。已有安装目录时，上面的命令会停止。升级、回滚、Windows 远程安装和权限设置见 [安装与维护](INSTALL.md)。

面板默认跟随 Cockpit 的语言。中文环境显示简体中文，其他语言环境显示英文。用顶栏的语言菜单随时切换，选择「跟随 Cockpit」可恢复自动模式。浏览器会记住手动选择，侧栏语言仍由 Cockpit 控制。

### 自定义外观

点顶栏「外观」，可以换头像、设置背景图和主题色。选择预设颜色，或直接输入 `#RRGGBB`。背景图可以放在顶栏、页面或两处同时显示。拖动滑块调整图片强度和垂直位置，点击「保存外观」生效。选择「恢复默认」后再保存即可清除自定义外观。

支持 PNG、JPEG、WebP，单张最大 10 MB、4000 万像素。图片在浏览器端缩放并重新编码。外观保存在当前浏览器的站点存储中，不会上传到服务器或写入日志。共用浏览器配置文件的其他人也可能看到这些图片。

### 能看到什么

| 页面 | 主要读数 |
| --- | --- |
| 磁盘与 RAID | 整盘和阵列的吞吐、IOPS、延迟、同步进度、降级状态、SMART、挂载点 |
| SAS 与背板 | SES 槽位、PHY 错误增量、HBA 上行链路和支持的控制器芯片温度 |
| CPU、内存与 GPU | 每线程负载、NUMA、内存和交换空间、NVIDIA 显存占用与计算进程 |
| 网络与 IPMI | 接口协商速率、双向流量、丢包、风扇转速、温度和整机功耗 |

### 按机箱调整布局

默认按机箱分组，槽号从小到大排列，列数随窗口宽度变化。打开「设置」→「按检测结果填入」，按机箱上的顺序改写槽号。没有 SES 的机器也可以用序列号或 WWN 给硬盘定位。未匹配的设备仍会列出。

设置里还能选网口、指定温度和功率传感器、调整各组采样间隔。「应用」只对当前页面生效。要长期使用，请导出配置，保存到服务器的 `~/.config/hardware-monitor/config.json` 后刷新。已有日志配置时保留原来的 `logging` 字段。参见[配置示例](examples/config.example.json)和[字段说明](INSTALL.md#可选的主机配置)。

### 数据来源

- 「仅系统接口」使用 Linux 的 `/proc`、`sysfs` 和 `lsblk`。可读取 Linux MD、SES、hwmon 和内核提供的 SATA、PCIe 链路信息。此模式不调用 IPMI、SMART 或厂商工具。
- 兼容的 MegaRAID 和 PERC 控制器可通过已有的 StorCLI 或 PERC CLI 读取虚拟盘、物理盘和磁盘组。热备盘单独列出。控制器没有报告成员关系时，只显示系统能确认的信息。

插件复用 Cockpit 会话，只读采集硬件信息，不增加监听端口或常驻服务。IPMI、SMART 和直通卡温度可能需要[管理员辅助程序](INSTALL.md)。日志默认关闭。启用后只写入指定文件系统，每个文件最多 500 MB，连同当前文件共保留 10 个。页面隐藏时会暂停自动采样。

[桌面截图](docs/dashboard.png) · [平板深色主题](docs/tablet-dark.png) · [手机截图](docs/mobile.png) · 截图使用模拟数据。

## English

Find drive bays, check array health and read server temperatures in Cockpit. Select a Linux MD member to see its slot, negotiated link speed and SAS PHY errors. On hardware RAID systems, the panel lists virtual drives separately from physical disks reported by the controller.

### Installation

The host needs Linux, Cockpit 360 or later, Python 3.10 or later and `lsblk`.

1. Download `cockpit-hardware-monitor-install.zip` and its `.sha256` file from [Releases](https://github.com/HarryHuangQi/cockpit-hardware-monitor/releases/latest).
2. On the server, sign in as the regular user who runs Cockpit. For a first install, run the [shell commands above](#install-commands) in the download directory. They verify both checksums and stop if the plugin directory already exists.
3. Sign back in to Cockpit and select **Hardware Monitor** in the sidebar.

For upgrades over SSH, set `MONITOR_SSH` to a non-root OpenSSH host alias. From the extracted installer directory, run `python -B tools/release.py preflight`, then `python -B tools/release.py install`. Check the target before confirming. Use `rollback` to restore the latest backup or `uninstall` to remove the user package. [Detailed instructions in Chinese](INSTALL.md) cover optional permissions and logging.

The panel follows Cockpit by default. Chinese locales use Simplified Chinese. Other locales use English. Pick **English** or **中文** in the toolbar to override the language in this browser. Select **Follow Cockpit** to clear the override. The sidebar always uses Cockpit’s language.

### Customize the panel

Open **Appearance** to change the avatar, background and accent color. Pick a swatch or enter a `#RRGGBB` value. Place the background in the header, on the page or both. Adjust its intensity and vertical position, then click **Save appearance**. To clear your changes, choose **Reset to defaults** and save.

PNG, JPEG and WebP files up to 10 MB and 40 megapixels are supported. The browser resizes and re-encodes each image, then stores it with your preferences in local site storage. Images stay out of uploads and monitoring logs. Anyone sharing this browser profile may see them.

### What the panel shows

| View | Readings |
| --- | --- |
| Disks and RAID | Per-disk and array throughput, IOPS, latency, rebuild progress, degraded arrays, SMART and mount points |
| SAS and drive bays | SES slot numbers, changes in PHY error counters, HBA uplink speed and controller temperature on supported cards |
| CPU, memory and GPU | Per-thread load, NUMA topology, RAM, swap, NVIDIA memory use and compute processes |
| Network and IPMI | Link speed, traffic in both directions, dropped packets, fan speeds, temperatures and system power |

### Match the layout to your chassis

The panel groups bays by enclosure, sorts them by slot number and adjusts the column count to fit the window. Open **Settings** and select **Use detected layout** to load the detected enclosures. Reorder the slot numbers in each panel and set its column count. On hosts without SES, use a serial number or WWN to place a drive. Unmatched drives stay visible.

You can also filter network interfaces, map temperature and power sensors, and set polling intervals in seconds. **Apply** lasts until reload. To keep your settings, use **Export settings**, save the file as `~/.config/hardware-monitor/config.json` on the host and reload. Keep any existing `logging` section when merging the [example settings](examples/config.example.json). Exported files can contain drive identifiers. Keep them private.

### Data sources

- Enable **Native sources only** (`nativeOnly`) to use `/proc`, sysfs and `lsblk` for Linux MD, SES, hwmon and available SATA and PCIe link rates. This skips IPMI, SMART and vendor tools.
- On compatible MegaRAID and PERC cards, the optional helper reads virtual drives, physical disks and disk groups through an existing StorCLI or PERC CLI installation. Hot spares are listed separately. The panel leaves membership unknown if the controller does not report it.

The plugin reads hardware data through the existing Cockpit session. It opens no additional ports and runs no background service. IPMI, SMART and HBA temperature readings may require the optional privileged helper. Logging is off by default. When enabled, the plugin writes to the configured filesystem and keeps up to ten files of 500 MB each, including the active file. Automatic sampling pauses when the page is hidden.

[Desktop](docs/dashboard-en.png) · [Tablet in dark mode](docs/tablet-dark-en.png) · [Mobile](docs/mobile-en.png) · All screenshots use simulated data.

## 构建与测试 / Build and test

构建需要 Python 3.10+ 和 Node.js 20+。浏览器测试还需要 Chrome。

Building requires Python 3.10+ and Node.js 20+. Browser tests also require Chrome.

```sh
npm ci --ignore-scripts
npm test
npm run build
npm run test:browser
python -B tools/source_zip.py
```

安装包、源码包和校验文件保存在 `dist/`。

The installer, source archive and checksums are written to `dist/`.

## 许可 / License

© 2026 HarryHuangQi · [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)

分发时请保留版权声明和完整许可文本。第三方依赖按各自的许可分发。

Keep the copyright notice and full license when redistributing the project. Third-party dependencies retain their own licenses.
