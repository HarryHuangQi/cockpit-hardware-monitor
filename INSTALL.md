# 安装与维护

作者 **HarryHuangQi** · [MITNC-1.0](LICENSE)

目标服务器需运行 Linux、Cockpit 360 或更高版本，提供 `/usr/bin/python3`（3.10+）、`cockpit-bridge`、`lsblk` 和常规的 procfs、sysfs。请用日常登录 Cockpit 的普通账号安装。插件没有常驻服务。

## 选择安装方式

### 在 Linux 上安装用户插件

下载并解压安装包，在解压目录中运行以下命令。若拿到的是源码，先在项目根目录执行 `python -B tools/release.py build`，构建机需有 Node.js 20+。

```sh
(cd dist/hardware-monitor && sha256sum -c SHA256SUMS) &&
mkdir -p "$HOME/.local/share/cockpit" &&
mkdir -m 700 "$HOME/.local/share/cockpit/hardware-monitor" &&
cp dist/hardware-monitor/* "$HOME/.local/share/cockpit/hardware-monitor/"
```

命令只用于首次安装，目标已存在时会停止。升级可使用下面的 SSH 脚本。手动卸载时将整个 `hardware-monitor` 目录移出 Cockpit 扫描路径，先保留一份备份。

### 从开发机通过 SSH 安装

需要 Python 3.10+、OpenSSH 和 SCP。先在自己的 OpenSSH 配置中定义主机别名，例如 `monitor-host`。用户名、端口、密钥都交由 OpenSSH 处理。先用 `ssh monitor-host` 核验主机指纹与登录账号。部署脚本要求主机密钥已受信任。

在 PowerShell 中设置 `$env:MONITOR_SSH = 'monitor-host'`，在 Bash 中设置 `export MONITOR_SSH=monitor-host`。此变量仅接受简单的主机名或别名，不接受 SSH 参数。

```sh
python -B tools/release.py preflight
python -B tools/release.py install
```

Windows 也可在同一终端运行 `./Preflight.cmd`、`./Deploy.cmd`。核对显示的用户、主机和端口，确认后输入 `YES`。安装脚本将文件上传至同级暂存目录，检查清单与 SHA-256，备份旧版之后再替换。遇到未知文件、软链接或校验不符时会停止。

登录或刷新 Cockpit，进入「硬件监控」或 **Hardware Monitor**。默认跟随 Cockpit，中文环境显示简体中文，其余语言显示英文。面板顶栏可单独切换语言。浏览器只保存手动选择，选择「跟随 Cockpit」可清除偏好。若菜单尚未出现，重新登录，检查 `cockpit-bridge --packages` 的输出。相同 Linux 账号的其他登录会话也能看到插件。

| 操作 | 命令 | Windows |
| --- | --- | --- |
| 恢复最近备份 | `python -B tools/release.py rollback` | `Rollback.cmd` |
| 卸载用户包 | `python -B tools/release.py uninstall` | `Uninstall.cmd` |

脚本备份位于 `~/.local/share/hardware-monitor-backups/`。回滚与卸载都保留独立辅助程序、用户配置和日志。

## 可选的硬件读取权限

默认安装只使用当前用户权限。需要管理员读取时，先检查 `dist/health.py`、`tools/admin.py` 和 `tools/admin_setup.py`。通过上述 SSH 别名、密钥认证及交互式 sudo 安装辅助程序。

```sh
python -B tools/admin.py install
```

安装用户包时也可一次运行 `python -B tools/release.py install --with-health`。辅助程序存放在 `/usr/local/libexec/hardware-monitor/health.py`，由 root 持有，无 setuid。它只支持 `ipmi`、`smart`、`hba` 三个参数。启用 Cockpit 顶栏的管理员访问后刷新页面。不要给用户目录中的程序授予 sudo 权限。单独卸载辅助程序用 `python -B tools/admin.py remove`。

- **IPMI** 需要本地 BMC 接口和 ipmitool，使用 `sensor list`。
- **SMART** 需要 smartctl。默认跳过未经确认的 SAT 透传设备。只有确认控制器、设备及休眠保护兼容后，才在开发机私有文件 `local/verified-sat.json` 中填写数组，每项为两个字符串组成的数组，依次为磁盘 sysfs WWID（`naa.` 加 16 位小写十六进制数）和控制器 PCI 地址（如 `0000:03:00.0`）。重新安装辅助程序生效。这份清单不会打包。
- **硬 RAID 与卡温** 优先使用内核提供的设备、RAID 级别和 hwmon 读数。需要控制器明细时，请使用新版辅助程序，升级时加 `--with-health`。支持的工具路径包括 `/opt/MegaRAID/storcli/storcli64`、`/opt/MegaRAID/perccli/perccli64`、`/opt/MegaRAID/perccli/perccli`、`/usr/sbin/storcli64` 和 `/usr/sbin/perccli64`。只调用 `/call show J nolog` 和 `/call show temperature J nolog`，命令见 [Broadcom 手册](https://docs.broadcom.com/doc/12352476)。不会安装工具、修改阵列或探测未核验的透传路径。
- **硬 RAID 的成员关系** 取自兼容工具返回的 `VD LIST` 和 `PD LIST`，按控制器 PCI 地址和磁盘组编号关联。同组的多个虚拟盘可以共用一批物理盘。槽位键包含控制器和机箱编号。不同固件的字段可能不同，没有明细时只能查看内核可见的设备。控制器未报告的空槽也不会自动补齐。
- **GPU** 通过 nvidia-smi 查询 NVIDIA 计算进程和设备指标。无 GPU 时其他页面仍可使用。

## 可选的主机配置

默认按机箱显示系统报告的槽位，关闭日志。打开「设置」，点「按检测结果填入」后修改。应用只影响当前页面，导出的文件不含日志目标。要保留设置，请在服务器上将配置合并到登录用户的 `~/.config/hardware-monitor/config.json`，使用 UTF-8 编码，建议文件权限为 `0600`。刷新后生效。升级旧版时请用 `panels` 重新定义原先的固定布局。

```json
{
  "panels": [
    {"name": "Shelf A", "box": "ENC-01", "columns": 3, "slots": [5, 4, 3, 2, 1, 0]},
    {"name": "Boot", "columns": 2, "slots": [{"serial": "DEMO-01"}, null]}
  ],
  "nativeOnly": true
}
```

- `panels` 按数组顺序显示。用检测结果中的 `box` 区分机箱。有多组同号槽位时必须指定来源。数字对应实际槽号，`null` 占位，序列号和 WWN 只匹配唯一的系统磁盘。未分组槽位另列。全局和分组都可设 `columns`，0 自动，1–32 固定。
- `interfaces` 是网络页要显示的接口名数组，默认全部显示。`sensors` 将 `Inlet_Temp`、`Outlet_Temp`、`Total_Power`、`CPU0_Temp` 或 `Controller/0000:05:00.0` 等项目映射到传感器名称。可填 `芯片/名称` 或 `PCI地址/芯片/名称` 区分 hwmon 同名读数。单位须匹配，优先使用唯一的 hwmon 读数，再查 IPMI。
- `intervals` 按秒设置。快速指标、硬件状态、硬件清单、IPMI、SMART、控制器对应 `fast`、`state`、`inventory`、`ipmi`、`smart`、`hba`。下限依次为 1、3、30、30、60、30 秒，上限均为 3600 秒。
- `disabled` 可单独停用 `ipmi`、`smart`、`hba`，例如 `["ipmi","smart"]`。`nativeOnly` 设为 `true` 后全部停用，并跳过 nvidia-smi。默认值为 `false`。

## 可选的日志

在服务器上先用 `findmnt -no SOURCE,UUID,TARGET -M /mnt/monitor` 核对独立数据盘的实际挂载点和文件系统 UUID。确认设备、目录和剩余空间后，在该盘根目录准备 `hardware-monitor-logs` 子目录，所有者为 Cockpit 登录用户，权限 `0700`。此目录只用于本插件。把 `"logging": {"mount": "/mnt/monitor", "uuid": "REPLACE-WITH-FILESYSTEM-UUID"}` 加到配置的顶层，替换为实际挂载点和 UUID，点击顶栏采集状态查看写入结果。

仅支持有 `/dev/disk/by-uuid` 设备链接的独立块设备文件系统根挂载。挂载路径请使用字母、数字、斜杠、连字符、点或下划线。拒绝根分区、目录符号链接及 UUID 不匹配的目标。无法写入时显示提示，不会改写到其他磁盘。

当前文件 `monitor.jsonl` 和最多 9 个历史文件共用目录锁。单文件最多 500,000,000 字节，每次追加一行前检查大小，轮转到上限时覆盖最旧的历史文件。文件权限为 `0600`。关闭、隐藏或暂停面板后停止自动采集，多个可见会话会各自记录。日志含序列号、挂载路径、进程名等信息，请勿直接公开。删除配置中的 `logging` 字段并刷新即可停止记录。

