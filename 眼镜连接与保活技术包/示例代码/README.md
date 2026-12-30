# 独立示例

## PowerShell只读检查

```powershell
powershell -ExecutionPolicy Bypass -File .\诊断眼镜.ps1 -Adb 'C:\Android\platform-tools\adb.exe' -Serial '目标序列号'
```

检查ADB授权、系统焦点和显示状态；不会唤醒、重启、安装、改权限或发通知。输出仍含设备信息，外发前脱敏。

## Node USB状态客户端

需要Node.js24+，无npm依赖；眼镜须已安装带a5-rayneo-v1本地socket的显示应用。

```powershell
node .\usb-status-client.mjs --adb 'C:\Android\platform-tools\adb.exe' --serial '目标序列号' --seconds 15
```

先正常停止原电脑服务/其他调试客户端，否则单连接租约会拒绝第二个连接。每秒status协议心跳，保持15秒后正常移除自己创建的forward；Ctrl+C也会清理。它只观察状态，不调用show/confirm/cancel，不恢复前台，不修改原实验数据。失败报错后结束，不自动重发任何请求。

本示例侧重连接最小实现，正式程序还应包含请求永久去重、事件持久化、设备绑定校验、状态审计及展示保护。未在本次整理中向实际眼镜运行示例，避免争抢现有服务和触发新刺激。
