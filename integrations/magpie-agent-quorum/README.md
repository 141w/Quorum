# magpie-agent-quorum

把 Quorum（Agent Hub）的群主接成一个 magpie Agent：在 Magpie 的 Agents 页给「Quorum · Agent Hub」选一个模型，Magpie 会把模型和网关写进 Quorum 自己的配置里。

```sh
magpie plugin add ./integrations/magpie-agent-quorum
```

装完只是把这个 Agent 注册到 Agents 页：此时 `magpie ls` 里那一行仍是 `—`，真正的接入要等你在 Agents 页给它选一个模型，才由 `connect()` 写入下面这些键。

然后在 Agents 页给 Quorum 选模型。magpie 会原子地改两个文件，并在断开时把原值放回去：

| 文件 | 键 | 作用 |
|---|---|---|
| `~/.agent-hub/pi/models.json` | `providers.magpie` | pi 的 provider：`baseUrl` 指向 `gateway.v1`，`apiKey` 是 magpie 给这个 Agent 的 key，`models` 是可选模型 |
| `~/.agent-hub/hub.json` | `quorum.model`、`quorum.provider` | 群主选中的模型和 provider |

其他字段（包括原有的 `hub` provider、`hub.json` 里的其余配置）不会被覆盖。

群主在每次巡检时读取配置；改完等下一次巡检，或重启 Hub。群主默认是关闭的（`hub.json` 的 `quorum.enabled: false`），本插件不替你打开它。

断开（在 Agents 页选回自己的模型，或关掉这个 Agent）会恢复上面这些键的旧值，并删除 magpie 新建的键。

## 卸载

`plugin rm` 必须用绝对路径：注册表里存的是安装时解析出的绝对路径，把同一个相对路径交给 `rm` 会报 `no plugin`。

```sh
magpie plugin rm "$(cd integrations/magpie-agent-quorum && pwd)"
```

## 测试

```sh
node --test integrations/magpie-agent-quorum/test/agent.test.mjs
```
