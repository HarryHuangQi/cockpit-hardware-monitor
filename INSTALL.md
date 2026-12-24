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

登录或刷新 Cockpit，进入「硬件监控」。若菜单尚未出现，重新登录，检查 `cockpit-bridge --packages` 的输出。相同 Linux 账号的其他登录会话也能看到插件。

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
- **直通卡温度** 依赖 mpt3sas 和已有的 `/opt/MegaRAID/storcli/storcli64`，只运行 `/call show J nolog` 和 `/call show temperature J nolog`。只显示成功匹配控制器编号和 PCI 地址的 ROC 温度。部分型号及固件不提供此读数。
- **GPU** 通过 nvidia-smi 查询 NVIDIA 计算进程和设备指标。无 GPU 时其他页面仍可使用。

## 可选的主机配置

服务器上的 `~/.config/hardware-monitor/config.json` 为 UTF-8 JSON。不存在时显示 SES 逻辑槽位，关闭日志。每次修改后刷新页面。以下字段互相独立，不使用的配置可以删去。

```json
{
  "layout": "12+2",
  "rearSerial": "DEMO-01",
  "internalSerial": "DEMO-05",
  "logging": {
    "mount": "/mnt/monitor",
    "uuid": "REPLACE-WITH-FILESYSTEM-UUID"
  }
}
```

仅在确认机箱有 12 个前置槽、2 个后置槽，且单个 SES 机箱报告编号 0–15 时使用 `12+2`。前置槽为 0–11，12–15 单独折叠。后置 SATA 和内部 NVMe 按实际序列号匹配，不根据盘符猜测位置。示例值需要替换。

## 可选的日志

在服务器上先用 `findmnt -no SOURCE,UUID,TARGET -M /mnt/monitor` 核对独立数据盘的实际挂载点和文件系统 UUID。确认设备、目录和剩余空间后，在该盘根目录准备 `hardware-monitor-logs` 子目录，所有者为 Cockpit 登录用户，权限 `0700`。此目录只用于本插件。把实际挂载点与 UUID 写入上述配置，点击顶栏采集状态查看写入结果。

仅支持有 `/dev/disk/by-uuid` 设备链接的独立块设备文件系统根挂载。挂载路径请使用字母、数字、斜杠、连字符、点或下划线。拒绝根分区、目录符号链接及 UUID 不匹配的目标。无法写入时显示提示，不会改写到其他磁盘。

当前文件 `monitor.jsonl` 和最多 9 个历史文件共用目录锁。单文件最多 500,000,000 字节，每次追加一行前检查大小，轮转到上限时覆盖最旧的历史文件。文件权限为 `0600`。关闭、隐藏或暂停面板后停止自动采集，多个可见会话会各自记录。日志含序列号、挂载路径、进程名等信息，请勿直接公开。删除配置中的 `logging` 字段并刷新即可停止记录。

